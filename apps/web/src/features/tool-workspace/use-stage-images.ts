/** The files the stage shows as pictures: the original, and what a run saved for it. */
import { useEffect, useState } from "react";

import type { Delivery, ItemMeta, SourceItem } from "@hexlode/core/engine";
import { type ImageMetadata, prepareSources, readMetadata } from "@hexlode/core/images";
import { ALL_IMAGE_TYPES, type ImageFormat } from "@hexlode/format";
import { deliveryFile } from "#/features/runs/delivery-files";
import { displayableBlob } from "#/features/runs/displayable";
import { MAX_SAVED_TRIED } from "#/features/tool-workspace/constants";

/** An object URL of the original: undefined while it is drawn, null when it cannot be. */
export function useOriginal(source: SourceItem) {
  const [shown, setShown] = useState<{ file: Blob; url: string | null } | null>(null);
  const { file } = source;
  const { format, name } = source.meta;
  useEffect(() => {
    if (!file) return;
    let current = true;
    let url: string | null = null;
    void displayableBlob(file, format, name).then(
      (image) => {
        if (!current) return;
        url = URL.createObjectURL(image);
        setShown({ file, url });
      },
      () => {
        if (current) setShown({ file, url: null });
      },
    );
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, format, name]);
  return shown && shown.file === file ? shown.url : undefined;
}

interface SavedFile {
  name: string;
  size: number;
  /** Absent when none of the files is an image the page can show. */
  image?: { url: string; meta: ItemMeta };
}

/** The first image among an item's files, or facts about its first file when none is an image. */
async function readSaved(
  delivery: Delivery,
  places: readonly number[],
): Promise<{ name: string; size: number; image?: { blob: Blob; meta: ItemMeta } } | null> {
  for (const place of places.slice(0, MAX_SAVED_TRIED)) {
    const blob = await deliveryFile(delivery, place);
    if (!blob) continue;
    const { name } = delivery.files[place];
    const input = { file: new File([blob], name), relativePath: name };
    const { sources } = await prepareSources([input], ALL_IMAGE_TYPES);
    if (sources.length === 0) continue;
    const { meta } = sources[0];
    // A slice of the ZIP has no type, which an image element wants to know.
    const typed = blob.slice(0, blob.size, `image/${meta.format}`);
    const image = { meta, blob: await displayableBlob(typed, meta.format, name) };
    return { name, size: blob.size, image };
  }
  const first = delivery.files[places[0]];
  return first ? { name: first.name, size: first.size } : null;
}

/** What the last run saved for an image, or null before a run and while it is read back. */
export function useSavedFile(delivery: Delivery | undefined, places: readonly number[] | undefined) {
  const [shown, setShown] = useState<{ delivery: Delivery; places: readonly number[]; saved: SavedFile } | null>(null);
  useEffect(() => {
    if (!delivery || !places || places.length === 0) return;
    let current = true;
    let url: string | undefined;
    void readSaved(delivery, places).then(
      (read) => {
        if (!current || !read) return;
        const { name, size } = read;
        let image: SavedFile["image"];
        if (read.image) {
          url = URL.createObjectURL(read.image.blob);
          image = { url, meta: read.image.meta };
        }
        setShown({ delivery, places, saved: { name, size, image } });
      },
      () => {
        // The files can still be downloaded; the stage stays on the live preview.
      },
    );
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [delivery, places]);
  return shown && shown.delivery === delivery && shown.places === places ? shown.saved : null;
}

/** The metadata a file holds: undefined while it is read, null when it cannot be. */
export function useMetadata(source: SourceItem) {
  const [read, setRead] = useState<{ file: Blob; metadata: ImageMetadata | null } | null>(null);
  const { file } = source;
  const { format } = source.meta;
  useEffect(() => {
    if (!file) return;
    let current = true;
    const load = async () => readMetadata(format as ImageFormat, new Uint8Array(await file.arrayBuffer()));
    void load().then(
      (metadata) => {
        if (current) setRead({ file, metadata });
      },
      () => {
        if (current) setRead({ file, metadata: null });
      },
    );
    return () => {
      current = false;
    };
  }, [file, format]);
  return read && read.file === file ? read.metadata : undefined;
}
