/**
 * Reads single files back out of a delivery, for result thumbnails, and packs several deliveries
 * into one. Output stores files in its
 * ZIP without compression, so a file is a slice of the archive: only the central directory and
 * the file's own header are read, never the whole archive. Plain TypeScript.
 */
import { createNameResolver, type Delivery } from "@hexlode/core/engine";
import { downloadZip } from "client-zip";

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const ZIP64_END = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
/** The end record is 22 bytes, followed by a comment of at most 65,535 bytes. */
const END_SEARCH = 22 + 0xffff;
const MAX_32 = 0xffffffff;

interface Entry {
  /** Where the entry's local header starts. */
  offset: number;
  size: number;
}

async function viewOf(blob: Blob, start: number, end: number) {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

const big = (view: DataView, at: number) => Number(view.getBigUint64(at, true));

/** Reads the 64-bit sizes and offset an entry keeps in its ZIP64 extra field. */
function zip64Values(view: DataView, at: number, length: number, entry: Entry, sizes: boolean) {
  for (let field = at; field + 4 <= at + length;) {
    const id = view.getUint16(field, true);
    const size = view.getUint16(field + 2, true);
    if (id === 1) {
      let value = field + 4;
      if (sizes) {
        entry.size = big(view, value + 8);
        value += 16;
      }
      if (entry.offset === MAX_32) entry.offset = big(view, value);
      return;
    }
    field += 4 + size;
  }
}

async function readDirectory(archive: Blob): Promise<Entry[] | null> {
  const tailStart = Math.max(0, archive.size - END_SEARCH);
  const tail = await viewOf(archive, tailStart, archive.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END_OF_DIRECTORY) end -= 1;
  if (end < 0) return null;
  let count = tail.getUint16(end + 10, true);
  let directorySize = tail.getUint32(end + 12, true);
  let directoryStart = tail.getUint32(end + 16, true);
  const locator = end - 20;
  if (locator >= 0 && tail.getUint32(locator, true) === ZIP64_LOCATOR) {
    const recordAt = big(tail, locator + 8);
    const record = await viewOf(archive, recordAt, recordAt + 56);
    if (record.getUint32(0, true) === ZIP64_END) {
      count = big(record, 32);
      directorySize = big(record, 40);
      directoryStart = big(record, 48);
    }
  }
  const directory = await viewOf(archive, directoryStart, directoryStart + directorySize);
  const entries: Entry[] = [];
  for (let at = 0, index = 0; index < count && at + 46 <= directory.byteLength; index += 1) {
    if (directory.getUint32(at, true) !== CENTRAL_HEADER) return null;
    const nameLength = directory.getUint16(at + 28, true);
    const extraLength = directory.getUint16(at + 30, true);
    const commentLength = directory.getUint16(at + 32, true);
    const entry = {
      size: directory.getUint32(at + 20, true),
      offset: directory.getUint32(at + 42, true),
    };
    if (entry.size === MAX_32 || entry.offset === MAX_32) {
      zip64Values(directory, at + 46 + nameLength, extraLength, entry, entry.size === MAX_32);
    }
    entries.push(entry);
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

const directories = new WeakMap<Blob, Promise<Entry[] | null>>();

async function isZip(archive: Blob) {
  if (archive.size < 4) return false;
  return (await viewOf(archive, 0, 4)).getUint32(0, true) === LOCAL_HEADER;
}

/**
 * The file at `place` in the delivery's file list, or undefined when the delivery went to a
 * folder or the file is not there. A single file delivered as itself is the archive.
 */
export async function deliveryFile(delivery: Delivery, place: number): Promise<Blob | undefined> {
  const { archive } = delivery;
  if (!archive || place < 0 || place >= delivery.files.length) return undefined;
  if (!(await isZip(archive))) return delivery.files.length === 1 ? archive : undefined;
  let directory = directories.get(archive);
  if (!directory) {
    directory = readDirectory(archive);
    directories.set(archive, directory);
  }
  const entry = (await directory)?.[place];
  if (!entry) return undefined;
  const header = await viewOf(archive, entry.offset, entry.offset + 30);
  if (header.getUint32(0, true) !== LOCAL_HEADER) return undefined;
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  return archive.slice(start, start + entry.size);
}

/**
 * Several Outputs' files as one ZIP, in a folder per Output named after its archive. Browsers stop
 * a page after a few downloads, so this is the one way to be sure all of them arrive.
 */
export async function zipDeliveries(deliveries: Delivery[]) {
  const folderOf = createNameResolver();
  const entries: { name: string; input: Blob }[] = [];
  for (const delivery of deliveries) {
    const { archive, nodeId } = delivery;
    const named = archive instanceof File && archive.name.endsWith(".zip") ? archive.name.slice(0, -4) : nodeId;
    const folder = folderOf(named);
    for (const [place, { name }] of delivery.files.entries()) {
      const file = await deliveryFile(delivery, place);
      // Saying nothing would hand over a ZIP with files missing.
      if (!file) throw new Error(`${name} could not be read back.`);
      entries.push({ name: `${folder}/${name}`, input: file });
    }
  }
  return downloadZip(entries).blob();
}
