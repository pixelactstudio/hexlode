/**
 * Custom node modules from the Hub. A module is fetched by its SHA-256 from the API, checked to
 * hash to exactly that, and kept in a cache for the next run. Nothing the server or the cache says
 * is trusted without the hash matching.
 */
import {
  MAX_CUSTOM_NODE_MODULE_BYTES,
  sha256Hex,
  CustomNodeError,
  type CustomNodeSource,
} from "@hexlode/core/custom-nodes";
import { SHA256_HEX } from "@hexlode/format";
import { MODULE_DOWNLOAD_TIMEOUT_MS, moduleDownloadPath } from "#/features/custom-nodes/constants";
import type { ModuleCache } from "#/features/custom-nodes/module-cache";

export interface HubCustomNodeSourceOptions {
  /** The API's origin, such as `https://api.example.com`. */
  apiUrl: string;
  cache?: ModuleCache;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Reads a response body, refusing one larger than a module may be. */
async function readModule(response: Response): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_CUSTOM_NODE_MODULE_BYTES) {
    throw new CustomNodeError("module_too_large", "The custom node module is larger than 4 MB.");
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_CUSTOM_NODE_MODULE_BYTES) {
      await reader.cancel();
      throw new CustomNodeError("module_too_large", "The custom node module is larger than 4 MB.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function createHubCustomNodeSource({
  apiUrl,
  cache,
  fetch: fetchModule = globalThis.fetch.bind(globalThis),
  timeoutMs = MODULE_DOWNLOAD_TIMEOUT_MS,
}: HubCustomNodeSourceOptions): CustomNodeSource {
  return {
    async load({ sha256 }) {
      if (!SHA256_HEX.test(sha256))
        throw new CustomNodeError("hash_mismatch", "A custom node is listed without a valid SHA-256.");
      const cached = await cache?.get(sha256);
      if (cached && (await sha256Hex(cached)) === sha256) return cached;

      const url = new URL(moduleDownloadPath(sha256), apiUrl);
      let response: Response;
      try {
        response = await fetchModule(url, { credentials: "omit", signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        throw new Error("The custom node could not be downloaded. Check your connection and try again.");
      }
      if (response.status === 404) throw new Error("This custom node is not on the Hub.");
      if (!response.ok) throw new Error("The Hub could not send this custom node. Try again later.");
      const bytes = await readModule(response);
      if ((await sha256Hex(bytes)) !== sha256) {
        throw new CustomNodeError("hash_mismatch", "The downloaded module does not match its SHA-256.");
      }
      await cache?.put(sha256, bytes);
      return bytes;
    },
  };
}
