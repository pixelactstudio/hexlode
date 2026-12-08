/**
 * Reads the parts of a WebAssembly binary that the JavaScript API does not show: the signature of
 * each exported function and the limits of each memory. Only runs on modules that already compiled,
 * so the binary is well formed; anything this reader does not understand is refused.
 */
import { type FunctionSignature, type WasmValueType } from "#/custom-nodes/constants";
import { CustomNodeError } from "#/custom-nodes/errors";

export const EXPORT_KIND_FUNCTION = 0;
export const EXPORT_KIND_MEMORY = 2;

export interface MemoryLimits {
  /** Bit 0: a maximum is declared. Bit 1: shared. Bit 2: 64-bit addresses. */
  flags: number;
  minimumPages: number;
  maximumPages: number | null;
}

export interface ModuleExport {
  name: string;
  kind: number;
  index: number;
}

export interface ModuleLayout {
  types: FunctionSignature[];
  /** Imported functions come first in the function index space. */
  importedFunctions: number;
  /** For each function the module defines, the index of its type. */
  functionTypes: number[];
  memories: MemoryLimits[];
  exports: ModuleExport[];
}

const SECTION_TYPE = 1;
const SECTION_IMPORT = 2;
const SECTION_FUNCTION = 3;
const SECTION_MEMORY = 5;
const SECTION_EXPORT = 7;

const FUNCTION_TYPE_FORM = 0x60;

const VALUE_TYPES: Record<number, WasmValueType> = {
  0x7f: "i32",
  0x7e: "i64",
  0x7d: "f32",
  0x7c: "f64",
  0x7b: "v128",
  0x70: "funcref",
  0x6f: "externref",
};

const unreadable = () => new CustomNodeError("invalid_module", "The module could not be read.");

interface Reader {
  bytes: Uint8Array;
  offset: number;
  end: number;
}

function readByte(reader: Reader): number {
  if (reader.offset >= reader.end) throw unreadable();
  const value = reader.bytes[reader.offset] as number;
  reader.offset += 1;
  return value;
}

/** An unsigned LEB128 number of at most 32 bits. */
function readU32(reader: Reader): number {
  let result = 0;
  for (let shift = 0; shift < 35; shift += 7) {
    const byte = readByte(reader);
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      if (result > 0xffffffff) throw unreadable();
      return result;
    }
  }
  throw unreadable();
}

function readName(reader: Reader): string {
  const length = readU32(reader);
  if (reader.offset + length > reader.end) throw unreadable();
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    reader.bytes.subarray(reader.offset, reader.offset + length),
  );
  reader.offset += length;
  return text;
}

function readValueType(reader: Reader): WasmValueType {
  const type = VALUE_TYPES[readByte(reader)];
  if (!type) throw new CustomNodeError("bad_signature", "The module uses value types this host does not read.");
  return type;
}

function readVector<T>(reader: Reader, read: (reader: Reader) => T): T[] {
  const count = readU32(reader);
  // Every entry takes at least one byte, so a count beyond the bytes left is a damaged binary.
  if (count > reader.end - reader.offset) throw unreadable();
  return Array.from({ length: count }, () => read(reader));
}

function readFunctionType(reader: Reader): FunctionSignature {
  if (readByte(reader) !== FUNCTION_TYPE_FORM) {
    throw new CustomNodeError("bad_signature", "The module uses type definitions this host does not read.");
  }
  return { params: readVector(reader, readValueType), results: readVector(reader, readValueType) };
}

function readMemory(reader: Reader): MemoryLimits {
  const flags = readU32(reader);
  if ((flags & ~1) !== 0) {
    throw new CustomNodeError("bad_signature", "A custom node's memory must be unshared, with 32-bit addresses.");
  }
  const minimumPages = readU32(reader);
  const maximumPages = (flags & 1) === 1 ? readU32(reader) : null;
  return { flags, minimumPages, maximumPages };
}

function readExport(reader: Reader): ModuleExport {
  const name = readName(reader);
  const kind = readByte(reader);
  const index = readU32(reader);
  return { name, kind, index };
}

/** The layout of a compiled module's binary. */
export function readModuleLayout(bytes: Uint8Array): ModuleLayout {
  const layout: ModuleLayout = { types: [], importedFunctions: 0, functionTypes: [], memories: [], exports: [] };
  const reader: Reader = { bytes, offset: 8, end: bytes.byteLength };
  while (reader.offset < bytes.byteLength) {
    const id = readByte(reader);
    const size = readU32(reader);
    const end = reader.offset + size;
    if (end > bytes.byteLength) throw unreadable();
    const section: Reader = { bytes, offset: reader.offset, end };
    switch (id) {
      case SECTION_TYPE:
        layout.types = readVector(section, readFunctionType);
        break;
      case SECTION_IMPORT:
        if (readU32(section) > 0) throw new CustomNodeError("has_imports", "A custom node must not import anything.");
        break;
      case SECTION_FUNCTION:
        layout.functionTypes = readVector(section, readU32);
        break;
      case SECTION_MEMORY:
        layout.memories = readVector(section, readMemory);
        break;
      case SECTION_EXPORT:
        layout.exports = readVector(section, readExport);
        break;
      default:
        break;
    }
    reader.offset = end;
  }
  return layout;
}

/** The signature of the function at an index of the function index space. */
export function functionSignature(layout: ModuleLayout, index: number): FunctionSignature | undefined {
  const defined = index - layout.importedFunctions;
  if (defined < 0) return undefined;
  const typeIndex = layout.functionTypes[defined];
  return typeIndex === undefined ? undefined : layout.types[typeIndex];
}

export function sameSignature(a: FunctionSignature, b: FunctionSignature) {
  return (
    a.params.length === b.params.length &&
    a.results.length === b.results.length &&
    a.params.every((type, index) => type === b.params[index]) &&
    a.results.every((type, index) => type === b.results[index])
  );
}
