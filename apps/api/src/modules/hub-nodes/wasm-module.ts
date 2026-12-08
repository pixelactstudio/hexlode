import { HUB_NODE_MODULE_MAX_BYTES, WASM_MODULE_HEADER } from "@hexlode/api-contract/constants";

/** Whether the bytes start like a WebAssembly binary module, version 1. */
export function hasWasmHeader(bytes: Uint8Array): boolean {
  return bytes.length >= WASM_MODULE_HEADER.length && WASM_MODULE_HEADER.every((byte, index) => bytes[index] === byte);
}

export function isWithinModuleLimit(sizeBytes: number): boolean {
  return sizeBytes > 0 && sizeBytes <= HUB_NODE_MODULE_MAX_BYTES;
}

/** Lower-case hex SHA-256, the address a custom node is stored and fetched under. */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
