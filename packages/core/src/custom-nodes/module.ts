/**
 * Checks a custom node's WebAssembly module against the ABI and reads its manifest. Uses only the
 * WebAssembly and Web Crypto APIs, so it runs in browsers, workers, Node and Bun alike.
 *
 * The checks before instantiation run no code of the module. Instantiating it and reading its
 * manifest do, so hosts that must stay responsive call `inspectModule` in a worker they can stop.
 */
import { type CustomNodeManifest, customNodeManifestSchema, MAX_CUSTOM_NODE_MANIFEST_BYTES } from "@hexlode/format";

import {
  CUSTOM_NODE_ABI_VERSION,
  EXPORT_ABI_VERSION,
  EXPORT_ALLOC,
  EXPORT_MANIFEST,
  EXPORT_MEMORY,
  EXPORT_PROCESS,
  MAX_CUSTOM_NODE_MEMORY_BYTES,
  MAX_CUSTOM_NODE_MEMORY_PAGES,
  MAX_CUSTOM_NODE_MODULE_BYTES,
  REQUIRED_FUNCTIONS,
  WASM_MAGIC,
} from "#/custom-nodes/constants";
import { CustomNodeError, guestFailure } from "#/custom-nodes/errors";
import {
  EXPORT_KIND_FUNCTION,
  EXPORT_KIND_MEMORY,
  functionSignature,
  readModuleLayout,
  sameSignature,
} from "#/custom-nodes/wasm-binary";

/** A module that passed every check, with the manifest it reports. */
export interface InspectedModule {
  sha256: string;
  manifest: CustomNodeManifest;
}

/** A module whose binary passed the checks that run none of its code. */
export interface CheckedModule {
  sha256: string;
  module: WebAssembly.Module;
}

/** The exports of a running module, typed as the ABI defines them. */
export interface GuestExports {
  memory: WebAssembly.Memory;
  abiVersion: () => unknown;
  alloc: (length: number) => unknown;
  manifest: () => unknown;
  process: (
    settingsPointer: number,
    settingsLength: number,
    width: number,
    height: number,
    rgbaPointer: number,
    rgbaLength: number,
  ) => unknown;
}

/** Lower-case hex SHA-256, the address a module is stored, fetched and named under. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hasWasmMagic(bytes: Uint8Array) {
  return bytes.byteLength >= WASM_MAGIC.length && WASM_MAGIC.every((byte, index) => bytes[index] === byte);
}

/**
 * Size, format, imports, exports, signatures and memory limits, without running the module. Every
 * memory must declare a maximum of at most `MAX_CUSTOM_NODE_MEMORY_PAGES`.
 */
export async function checkModule(bytes: Uint8Array): Promise<CheckedModule> {
  if (bytes.byteLength > MAX_CUSTOM_NODE_MODULE_BYTES) {
    throw new CustomNodeError("module_too_large", "A custom node's module must be at most 4 MB.");
  }
  if (!hasWasmMagic(bytes)) {
    throw new CustomNodeError("invalid_module", "This is not a WebAssembly module.");
  }
  const copy = new Uint8Array(bytes);
  let module: WebAssembly.Module;
  try {
    module = await WebAssembly.compile(copy);
  } catch {
    throw new CustomNodeError("invalid_module", "The WebAssembly module does not compile.");
  }
  if (WebAssembly.Module.imports(module).length > 0) {
    throw new CustomNodeError("has_imports", "A custom node must not import anything.");
  }
  const exported = new Map(WebAssembly.Module.exports(module).map((entry) => [entry.name, entry.kind]));
  const required: [name: string, kind: string][] = [
    [EXPORT_MEMORY, "memory"],
    ...Object.keys(REQUIRED_FUNCTIONS).map((name): [string, string] => [name, "function"]),
  ];
  for (const [name, kind] of required) {
    const found = exported.get(name);
    if (found === undefined) throw new CustomNodeError("missing_export", `The module does not export ${name}.`);
    if (found !== kind) throw new CustomNodeError("bad_signature", `The module's ${name} is not a ${kind}.`);
  }

  const layout = readModuleLayout(copy);
  for (const [name, expected] of Object.entries(REQUIRED_FUNCTIONS)) {
    const entry = layout.exports.find(
      (candidate) => candidate.name === name && candidate.kind === EXPORT_KIND_FUNCTION,
    );
    const actual = entry && functionSignature(layout, entry.index);
    if (!actual || !sameSignature(actual, expected)) {
      throw new CustomNodeError("bad_signature", `The module's ${name} does not have the signature of ABI version 1.`);
    }
  }
  const memoryExport = layout.exports.find(
    (entry) => entry.name === EXPORT_MEMORY && entry.kind === EXPORT_KIND_MEMORY,
  );
  const memory = memoryExport && layout.memories[memoryExport.index];
  if (!memory) throw new CustomNodeError("missing_export", "The module does not export its memory.");
  // A declared maximum lets the engine refuse growth itself, so a module cannot make the host
  // reserve or commit more than the limit while it runs, before any check after a call could stop it.
  for (const limits of layout.memories) {
    if (limits.minimumPages > MAX_CUSTOM_NODE_MEMORY_PAGES) {
      throw new CustomNodeError("out_of_memory", "The module asks for more than 512 MB of memory.");
    }
    if (limits.maximumPages === null) {
      throw new CustomNodeError("out_of_memory", "The module's memory must declare a maximum of at most 512 MB.");
    }
    if (limits.maximumPages > MAX_CUSTOM_NODE_MEMORY_PAGES) {
      throw new CustomNodeError("out_of_memory", "The module's memory maximum is more than 512 MB.");
    }
  }
  return { sha256: await sha256Hex(copy), module };
}

/** Starts a module with nothing to import. Every call gets a fresh instance. */
export async function instantiateGuest(module: WebAssembly.Module): Promise<GuestExports> {
  let instance: WebAssembly.Instance;
  try {
    instance = await WebAssembly.instantiate(module, {});
  } catch (reason) {
    throw guestFailure(reason);
  }
  const { exports } = instance;
  const memory = exports[EXPORT_MEMORY];
  const abiVersion = exports[EXPORT_ABI_VERSION];
  const alloc = exports[EXPORT_ALLOC];
  const manifest = exports[EXPORT_MANIFEST];
  const process = exports[EXPORT_PROCESS];
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof abiVersion !== "function" ||
    typeof alloc !== "function" ||
    typeof manifest !== "function" ||
    typeof process !== "function"
  ) {
    throw new CustomNodeError("missing_export", "The module does not export what ABI version 1 needs.");
  }
  return {
    memory,
    abiVersion: abiVersion as GuestExports["abiVersion"],
    alloc: alloc as GuestExports["alloc"],
    manifest: manifest as GuestExports["manifest"],
    process: process as GuestExports["process"],
  };
}

/** Calls into the module, turning a trap or exhausted memory into a custom node error. */
export function callGuest<T>(call: () => T): T {
  try {
    return call();
  } catch (reason) {
    throw guestFailure(reason);
  }
}

/** Fails once the module's memory has grown past the limit, whatever it declared. */
export function checkMemory(memory: WebAssembly.Memory) {
  if (memory.buffer.byteLength > MAX_CUSTOM_NODE_MEMORY_BYTES) {
    throw new CustomNodeError("out_of_memory", "The custom node used more than 512 MB of memory.");
  }
}

/** Splits an i64 result into the pointer (high 32 bits) and length (low 32 bits) it packs. */
export function unpackPointer(value: bigint) {
  return { pointer: Number(BigInt.asUintN(32, value >> 32n)), length: Number(BigInt.asUintN(32, value)) };
}

/** A copy of a range of the module's memory, or null when the range is outside it. */
export function readGuestBytes(
  memory: WebAssembly.Memory,
  pointer: number,
  length: number,
): Uint8Array<ArrayBuffer> | null {
  if (pointer + length > memory.buffer.byteLength) return null;
  return new Uint8Array(memory.buffer, pointer, length).slice();
}

/** Reads and checks the manifest of a running module. */
export function readManifest(guest: GuestExports): CustomNodeManifest {
  const version = callGuest(() => guest.abiVersion());
  if (version !== CUSTOM_NODE_ABI_VERSION) {
    throw new CustomNodeError("abi_version", "The module is not built for custom node ABI version 1.");
  }
  const packed = callGuest(() => guest.manifest());
  checkMemory(guest.memory);
  if (typeof packed !== "bigint" || packed < 0n) {
    throw new CustomNodeError("bad_manifest", "The module did not return its manifest.");
  }
  const { pointer, length } = unpackPointer(packed);
  if (length === 0 || length > MAX_CUSTOM_NODE_MANIFEST_BYTES) {
    throw new CustomNodeError("bad_manifest", "The module's manifest must be between 1 byte and 16 KB.");
  }
  const bytes = readGuestBytes(guest.memory, pointer, length);
  if (!bytes) throw new CustomNodeError("bad_manifest", "The module's manifest lies outside its memory.");
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new CustomNodeError("bad_manifest", "The module's manifest is not UTF-8 JSON.");
  }
  const parsed = customNodeManifestSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? ` at ${issue.path.join(".")}` : "";
    throw new CustomNodeError(
      "bad_manifest",
      `The module's manifest is not valid${where}: ${issue?.message ?? "unknown problem"}.`,
    );
  }
  return parsed.data;
}

/**
 * Checks a module and reads its manifest: the size, the format, no imports, the exports and their
 * signatures, the memory limits, the ABI version and the manifest. Returns the module's SHA-256
 * and its manifest, or throws a `CustomNodeError` naming the first check that failed.
 */
export async function inspectModule(bytes: Uint8Array): Promise<InspectedModule> {
  const { sha256, module } = await checkModule(bytes);
  const guest = await instantiateGuest(module);
  return { sha256, manifest: readManifest(guest) };
}
