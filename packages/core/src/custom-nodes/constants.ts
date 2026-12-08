/**
 * The custom node ABI, version 1, and the limits every host holds a module to. The native host in
 * `crates/hexlode-wasm-host` enforces the same numbers.
 */

export const CUSTOM_NODE_ABI_VERSION = 1;

/** Modules are content-addressed and downloaded before a run, so they stay small. */
export const MAX_CUSTOM_NODE_MODULE_BYTES = 4 * 1024 * 1024;

export const WASM_PAGE_BYTES = 64 * 1024;
/** The most memory a module may hold, declared or grown. */
export const MAX_CUSTOM_NODE_MEMORY_BYTES = 512 * 1024 * 1024;
export const MAX_CUSTOM_NODE_MEMORY_PAGES = MAX_CUSTOM_NODE_MEMORY_BYTES / WASM_PAGE_BYTES;

/** `\0asm` followed by binary format version 1, little-endian. */
export const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00] as const;

/** Bytes before the pixels of a module's output: width and height as little-endian u32. */
export const OUTPUT_HEADER_BYTES = 8;

/** How long one module call may run before its worker is stopped. */
export const CUSTOM_NODE_TIMEOUT_MS = 30_000;
/** How long reading a module's ABI version and manifest may take. */
export const CUSTOM_NODE_INSPECT_TIMEOUT_MS = 5_000;

/** Work estimates: a module call costs a worker start and a pass over the pixels. */
export const CUSTOM_NODE_MS_PER_MEGAPIXEL = 20;

export const EXPORT_MEMORY = "memory";
export const EXPORT_ABI_VERSION = "hexlode_abi_version";
export const EXPORT_ALLOC = "hexlode_alloc";
export const EXPORT_FREE = "hexlode_free";
export const EXPORT_MANIFEST = "hexlode_manifest";
export const EXPORT_PROCESS = "hexlode_process";

export type WasmValueType = "i32" | "i64" | "f32" | "f64" | "v128" | "funcref" | "externref";

export interface FunctionSignature {
  params: WasmValueType[];
  results: WasmValueType[];
}

/** Every function a module exports, with the signature the ABI fixes. */
export const REQUIRED_FUNCTIONS: Record<string, FunctionSignature> = {
  [EXPORT_ABI_VERSION]: { params: [], results: ["i32"] },
  [EXPORT_ALLOC]: { params: ["i32"], results: ["i32"] },
  [EXPORT_FREE]: { params: ["i32", "i32"], results: [] },
  [EXPORT_MANIFEST]: { params: [], results: ["i64"] },
  [EXPORT_PROCESS]: { params: ["i32", "i32", "i32", "i32", "i32", "i32"], results: ["i64"] },
};
