/**
 * The file format for stored results: a magic number, a JSON header and the payload buffers.
 * Readers can load the header alone.
 */
import { deserialisePayload, serialisePayload } from "@hexlode/core/engine";

const MAGIC = 0x48584331; // HXC1

export interface StoredBlob {
  json: string;
  /** Offsets relative to the start of the data section. */
  buffers: [start: number, length: number][];
}

export function encodeRecord<H>(header: H, payloads: (unknown | undefined)[]) {
  const buffers: Uint8Array[] = [];
  let offset = 0;
  const blobs: (StoredBlob | null)[] = payloads.map((payload) => {
    if (payload === undefined) return null;
    const serialised = serialisePayload(payload);
    const ranges = serialised.buffers.map((buffer): [number, number] => {
      buffers.push(buffer);
      const range: [number, number] = [offset, buffer.byteLength];
      offset += buffer.byteLength;
      return range;
    });
    return { json: serialised.json, buffers: ranges };
  });
  const headerBytes = new TextEncoder().encode(JSON.stringify({ header, blobs }));
  const prefix = new Uint8Array(8);
  const view = new DataView(prefix.buffer);
  view.setUint32(0, MAGIC);
  view.setUint32(4, headerBytes.byteLength);
  return { parts: [prefix, headerBytes, ...buffers], bytes: 8 + headerBytes.byteLength + offset };
}

export interface DecodedHeader<H> {
  header: H;
  blobs: (StoredBlob | null)[];
  dataStart: number;
}

export async function decodeHeader<H>(
  read: (start: number, length: number) => Promise<Uint8Array | undefined>,
): Promise<DecodedHeader<H> | undefined> {
  const prefix = await read(0, 8);
  if (!prefix || prefix.byteLength < 8) return undefined;
  const view = new DataView(prefix.buffer, prefix.byteOffset, 8);
  if (view.getUint32(0) !== MAGIC) return undefined;
  const length = view.getUint32(4);
  const headerBytes = await read(8, length);
  if (!headerBytes || headerBytes.byteLength < length) return undefined;
  const parsed = JSON.parse(new TextDecoder().decode(headerBytes)) as {
    header: H;
    blobs: (StoredBlob | null)[];
  };
  return { ...parsed, dataStart: 8 + length };
}

/** The size of the whole record file, from its header. */
export function recordBytes(record: DecodedHeader<unknown>) {
  const ends = record.blobs.flatMap((blob) => (blob?.buffers ?? []).map(([start, length]) => start + length));
  return record.dataStart + Math.max(0, ...ends);
}

/** Whether the file holds every byte its header lists, so it was not cut off mid-write. */
export async function isComplete(
  record: DecodedHeader<unknown>,
  read: (start: number, length: number) => Promise<Uint8Array | undefined>,
) {
  const last = await read(recordBytes(record) - 1, 1);
  return last?.byteLength === 1;
}

/** Undefined when the blob is missing or its data is cut short. */
export async function decodeBlob(
  record: DecodedHeader<unknown>,
  index: number,
  read: (start: number, length: number) => Promise<Uint8Array | undefined>,
) {
  const blob = record.blobs[index];
  if (!blob) return undefined;
  const head = blob.buffers[0];
  const last = blob.buffers.at(-1);
  if (!head || !last) return deserialisePayload(blob.json, []);
  const first = head[0];
  const needed = last[0] + last[1] - first;
  const data = await read(record.dataStart + first, needed);
  if (!data || data.byteLength !== needed) return undefined;
  const buffers = blob.buffers.map(([start, length]) => data.subarray(start - first, start - first + length));
  return deserialisePayload(blob.json, buffers);
}
