/**
 * Custom node modules for tests, assembled byte by byte. A small WebAssembly binary encoder and a
 * builder for modules that follow custom node ABI version 1, or break it in one chosen way, so
 * tests need no compiler. Every module is a few hundred bytes.
 */

const I32 = 0x7f;
const I64 = 0x7e;
type ValueType = typeof I32 | typeof I64;

/** Instruction opcodes the builder uses. */
const OP = {
  unreachable: 0x00,
  block: 0x02,
  loop: 0x03,
  if: 0x04,
  else: 0x05,
  end: 0x0b,
  br: 0x0c,
  brIf: 0x0d,
  call: 0x10,
  drop: 0x1a,
  select: 0x1b,
  localGet: 0x20,
  localSet: 0x21,
  localTee: 0x22,
  i32Load8U: 0x2d,
  i32Store: 0x36,
  i32Store8: 0x3a,
  memoryGrow: 0x40,
  i32Const: 0x41,
  i64Const: 0x42,
  i32Eq: 0x46,
  i32GeU: 0x4f,
  i32Add: 0x6a,
  i32And: 0x71,
  i32Xor: 0x73,
  i32Shl: 0x74,
  i32ShrU: 0x76,
  i64Or: 0x84,
  i64Shl: 0x86,
  i64ExtendI32U: 0xad,
  emptyBlock: 0x40,
} as const;

function unsigned(value: number): number[] {
  const bytes: number[] = [];
  let rest = value >>> 0;
  do {
    const byte = rest & 0x7f;
    rest >>>= 7;
    bytes.push(rest === 0 ? byte : byte | 0x80);
  } while (rest !== 0);
  return bytes;
}

function signed(value: bigint): number[] {
  const bytes: number[] = [];
  let rest = value;
  for (;;) {
    const byte = Number(rest & 0x7fn);
    rest >>= 7n;
    const done = (rest === 0n && (byte & 0x40) === 0) || (rest === -1n && (byte & 0x40) !== 0);
    bytes.push(done ? byte : byte | 0x80);
    if (done) return bytes;
  }
}

const i32 = (value: number) => [OP.i32Const, ...signed(BigInt(value))];
const i64 = (value: bigint) => [OP.i64Const, ...signed(value)];
const get = (local: number) => [OP.localGet, ...unsigned(local)];
const set = (local: number) => [OP.localSet, ...unsigned(local)];
const vector = (items: number[][]) => [...unsigned(items.length), ...items.flat()];
const text = (value: string) => {
  const bytes = [...new TextEncoder().encode(value)];
  return [...unsigned(bytes.length), ...bytes];
};
const section = (id: number, payload: number[]) => [id, ...unsigned(payload.length), ...payload];

export interface WasmFunction {
  params: ValueType[];
  results: ValueType[];
  /** Extra locals after the parameters. */
  locals?: ValueType[];
  /** Instructions, without the final `end`. */
  body: number[];
  /** The name it is exported under, if any. */
  export?: string;
}

export interface WasmModuleSpec {
  /** Imported functions, which come first in the function index space. */
  imports?: { module: string; name: string; params: ValueType[]; results: ValueType[] }[];
  functions: WasmFunction[];
  memory?: { minimum: number; maximum?: number; export?: string };
  data?: { offset: number; bytes: Uint8Array }[];
  /** A custom section, so otherwise equal modules hash differently. */
  label?: string;
}

/** Encodes a module in the WebAssembly binary format. */
export function encodeWasmModule(spec: WasmModuleSpec): Uint8Array<ArrayBuffer> {
  const imports = spec.imports ?? [];
  const signatures = [...imports, ...spec.functions].map(({ params, results }) => [
    0x60,
    ...unsigned(params.length),
    ...params,
    ...unsigned(results.length),
    ...results,
  ]);
  const bytes = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
  bytes.push(...section(1, vector(signatures)));
  if (imports.length > 0) {
    bytes.push(
      ...section(
        2,
        vector(imports.map((entry, index) => [...text(entry.module), ...text(entry.name), 0x00, ...unsigned(index)])),
      ),
    );
  }
  bytes.push(...section(3, vector(spec.functions.map((_, index) => unsigned(imports.length + index)))));
  if (spec.memory) {
    const { minimum, maximum } = spec.memory;
    const limits =
      maximum === undefined ? [0x00, ...unsigned(minimum)] : [0x01, ...unsigned(minimum), ...unsigned(maximum)];
    bytes.push(...section(5, vector([limits])));
  }
  const exports = spec.functions.flatMap((fn, index) =>
    fn.export === undefined ? [] : [[...text(fn.export), 0x00, ...unsigned(imports.length + index)]],
  );
  if (spec.memory?.export !== undefined) exports.push([...text(spec.memory.export), 0x02, 0x00]);
  bytes.push(...section(7, vector(exports)));
  const bodies = spec.functions.map((fn) => {
    const locals = (fn.locals ?? []).map((type) => [0x01, type]);
    const body = [...vector(locals), ...fn.body, OP.end];
    return [...unsigned(body.length), ...body];
  });
  bytes.push(...section(10, vector(bodies)));
  if (spec.data && spec.data.length > 0) {
    const segments = spec.data.map(({ offset, bytes: data }) => [
      0x00,
      ...i32(offset),
      OP.end,
      ...unsigned(data.length),
      ...data,
    ]);
    bytes.push(...section(11, vector(segments)));
  }
  if (spec.label !== undefined)
    bytes.push(...section(0, [...text("hexlode-test"), ...new TextEncoder().encode(spec.label)]));
  return new Uint8Array(bytes);
}

/** The manifest the test modules report unless told otherwise. */
export const INVERT_MANIFEST = {
  name: "Invert",
  version: "1.0.0",
  description: "Inverts red, green and blue, and keeps alpha.",
  settings: {
    type: "object",
    properties: { strength: { type: "number", title: "Strength", minimum: 0, maximum: 1, default: 1 } },
  },
};

/** Where the manifest and the fixed output of `process: { output }` sit in memory. */
const MANIFEST_OFFSET = 16;
const OUTPUT_OFFSET = 32 * 1024;

export type ProcessBehaviour =
  /** Inverts red, green and blue, keeps alpha, and returns the image at the same size. */
  | "invert"
  /** Traps with `unreachable`. */
  | "trap"
  /** Never returns. */
  | "loop"
  /** Grows its memory past 512 MB, then returns nothing. */
  | "grow"
  /** Returns a negative error code. */
  | { error: number }
  /** Returns these bytes, written to memory at a fixed place, as its output. */
  | { output: Uint8Array };

export interface CustomNodeModuleOptions {
  /** The manifest as JSON, or raw text for broken manifests. */
  manifest?: unknown;
  abiVersion?: number;
  process?: ProcessBehaviour;
  /** `hexlode_manifest` never returns. */
  manifestLoops?: boolean;
  /** `hexlode_manifest` returns this pointer and length instead of the manifest's. */
  manifestAt?: { pointer: number; length: number };
  /** Exports to leave out. */
  omit?: string[];
  /** Declares `hexlode_manifest` as returning i32 instead of i64. */
  wrongManifestSignature?: boolean;
  /** Imports a function from the host, which custom nodes may not do. */
  withImport?: boolean;
  memory?: { minimum: number; maximum?: number };
  label?: string;
}

function processBody(behaviour: ProcessBehaviour, alloc: number): { body: number[]; locals: ValueType[] } {
  if (behaviour === "trap") return { body: [OP.unreachable], locals: [] };
  if (behaviour === "loop") return { body: [OP.loop, OP.emptyBlock, OP.br, 0, OP.end, ...i64(0n)], locals: [] };
  if (behaviour === "grow") return { body: [...i32(8192), OP.memoryGrow, 0x00, OP.drop, ...i64(0n)], locals: [] };
  if (behaviour !== "invert") {
    if ("error" in behaviour) return { body: i64(BigInt(behaviour.error)), locals: [] };
    return { body: i64((BigInt(OUTPUT_OFFSET) << 32n) | BigInt(behaviour.output.byteLength)), locals: [] };
  }
  // Locals: 0 settings pointer, 1 settings length, 2 width, 3 height, 4 rgba pointer,
  // 5 rgba length, 6 output pointer, 7 byte index.
  const body = [
    ...get(5),
    ...i32(8),
    OP.i32Add,
    OP.call,
    ...unsigned(alloc),
    ...set(6),
    ...get(6),
    ...get(2),
    OP.i32Store,
    0x02,
    0x00,
    ...get(6),
    ...get(3),
    OP.i32Store,
    0x02,
    0x04,
    ...i32(0),
    ...set(7),
    OP.block,
    OP.emptyBlock,
    OP.loop,
    OP.emptyBlock,
    ...get(7),
    ...get(5),
    OP.i32GeU,
    OP.brIf,
    1,
    ...get(6),
    ...get(7),
    OP.i32Add,
    ...get(4),
    ...get(7),
    OP.i32Add,
    OP.i32Load8U,
    0x00,
    0x00,
    // The mask is 0 for alpha (every fourth byte) and 255 for red, green and blue.
    ...i32(0),
    ...i32(255),
    ...get(7),
    ...i32(3),
    OP.i32And,
    ...i32(3),
    OP.i32Eq,
    OP.select,
    OP.i32Xor,
    OP.i32Store8,
    0x00,
    0x08,
    ...get(7),
    ...i32(1),
    OP.i32Add,
    ...set(7),
    OP.br,
    0,
    OP.end,
    OP.end,
    ...get(6),
    OP.i64ExtendI32U,
    ...i64(32n),
    OP.i64Shl,
    ...get(5),
    ...i32(8),
    OP.i32Add,
    OP.i64ExtendI32U,
    OP.i64Or,
  ];
  return { body, locals: [I32, I32] };
}

/** A module that follows custom node ABI version 1, or breaks it as the options say. */
export function customNodeModule(options: CustomNodeModuleOptions = {}): Uint8Array<ArrayBuffer> {
  const manifestValue = options.manifest ?? INVERT_MANIFEST;
  const manifest = new TextEncoder().encode(
    typeof manifestValue === "string" ? manifestValue : JSON.stringify(manifestValue),
  );
  const manifestAt = options.manifestAt ?? { pointer: MANIFEST_OFFSET, length: manifest.byteLength };
  const behaviour = options.process ?? "invert";
  const omit = new Set(options.omit ?? []);
  const exported = (name: string) => (omit.has(name) ? undefined : name);
  const imports = options.withImport ? [{ module: "env", name: "log", params: [], results: [] }] : [];
  /** Function indices: imports first, then abi version, alloc, free, manifest, process. */
  const alloc = imports.length + 1;
  const processed = processBody(behaviour, alloc);

  const functions: WasmFunction[] = [
    { params: [], results: [I32], body: i32(options.abiVersion ?? 1), export: exported("hexlode_abi_version") },
    {
      // Grows the memory by enough pages for `length` bytes and returns where they start, or 0.
      params: [I32],
      results: [I32],
      locals: [I32],
      body: [
        ...get(0),
        ...i32(65535),
        OP.i32Add,
        ...i32(16),
        OP.i32ShrU,
        OP.memoryGrow,
        0x00,
        OP.localTee,
        1,
        ...i32(-1),
        OP.i32Eq,
        OP.if,
        I32,
        ...i32(0),
        OP.else,
        ...get(1),
        ...i32(16),
        OP.i32Shl,
        OP.end,
      ],
      export: exported("hexlode_alloc"),
    },
    { params: [I32, I32], results: [], body: [], export: exported("hexlode_free") },
    options.wrongManifestSignature
      ? { params: [], results: [I32], body: i32(MANIFEST_OFFSET), export: exported("hexlode_manifest") }
      : {
          params: [],
          results: [I64],
          body: options.manifestLoops
            ? [OP.loop, OP.emptyBlock, OP.br, 0, OP.end, ...i64(0n)]
            : i64((BigInt(manifestAt.pointer) << 32n) | BigInt(manifestAt.length)),
          export: exported("hexlode_manifest"),
        },
    {
      params: [I32, I32, I32, I32, I32, I32],
      results: [I64],
      locals: processed.locals,
      body: processed.body,
      export: exported("hexlode_process"),
    },
  ];
  const data: { offset: number; bytes: Uint8Array }[] = [{ offset: MANIFEST_OFFSET, bytes: manifest }];
  if (typeof behaviour === "object" && "output" in behaviour)
    data.push({ offset: OUTPUT_OFFSET, bytes: behaviour.output });
  return encodeWasmModule({
    imports,
    functions,
    memory: { ...(options.memory ?? { minimum: 1 }), export: exported("memory") },
    data,
    label: options.label,
  });
}

/** An output buffer as a module returns it: the 8-byte header, then the pixels. */
export function moduleOutput(width: number, height: number, pixels: Uint8Array): Uint8Array {
  const output = new Uint8Array(8 + pixels.byteLength);
  const view = new DataView(output.buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  output.set(pixels, 8);
  return output;
}
