import { downloadZip } from "client-zip";
import { createNameResolver, inInputOrder } from "./delivery-names.ts";
import type { OutputStore } from "./stores.ts";

/** Keeps delivered files in memory. Used in tests and for single-image quick tool previews. */
export function createMemoryOutputStore(): OutputStore & {
  files: (nodeId: string) => { name: string; bytes: Uint8Array }[];
} {
  const written = new Map<string, { name: string; bytes: Uint8Array; source?: number }[]>();
  return {
    async write(nodeId, name, bytes, source) {
      written.set(nodeId, [...(written.get(nodeId) ?? []), { name, bytes, source }]);
    },
    files: (nodeId) => written.get(nodeId) ?? [],
    async deliver(nodeId) {
      const resolve = createNameResolver();
      const files = inInputOrder(written.get(nodeId) ?? []).map(({ name, bytes, source }) => ({
        name: resolve(name),
        bytes,
        source,
      }));
      const archive =
        files.length > 0
          ? await downloadZip(
              files.map(({ name, bytes }) => ({ name, input: bytes, lastModified: new Date(0) })),
            ).blob()
          : undefined;
      return {
        nodeId,
        files: files.map(({ name, bytes, source }) => ({
          name,
          size: bytes.byteLength,
          ...(source === undefined ? {} : { source }),
        })),
        bytes: files.reduce((total, file) => total + file.bytes.byteLength, 0),
        archive,
      };
    },
  };
}
