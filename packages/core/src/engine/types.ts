/**
 * Engine contracts. The engine is plain TypeScript: no React, no DOM rendering.
 */

import type { Fault } from "./fault.ts";
import type { ItemFormat, ItemKind, NodeCatalogueEntry } from "@hexlode/format";

export type {
  Connection,
  DataFormat,
  DocumentFormat,
  EncodableFormat,
  ImageFormat,
  ItemFormat,
  ItemKind,
  ItemType,
  ItemTypeSet,
  NodeCategory,
  NodeMode,
  Pipeline,
  PipelineNode,
  Port,
} from "@hexlode/format";

/** Small, serialisable facts about an item. Used for skips, routing, stats and estimates. */
export interface ItemMeta {
  kind: ItemKind;
  format: ItemFormat;
  /** Relative path including the extension, for example `trip/beach.jpg`. */
  name: string;
  /** Encoded size in bytes, when the item has an encoded form. */
  size?: number;
  width?: number;
  height?: number;
  /** Camera orientation tag (1 to 8) for images. 5 to 8 display rotated a quarter turn. */
  orientation?: number;
  /** The file the item came from. Used by Compare. */
  source: { size: number; format: ItemFormat; width?: number; height?: number };
}

/** One unit flowing through a pipeline. The payload is kind specific and opaque to the engine. */
export interface Item<P = unknown> {
  meta: ItemMeta;
  payload: P;
}

export interface NodeOutput<P = unknown> {
  port: string;
  item: Item<P>;
}

/**
 * A combining node's output that passes one of its inputs on unchanged, by its place in arrival
 * order. The engine reloads the item from where it waited, so the node never holds the batch,
 * and the item keeps its step cache key and the source it came from.
 */
export interface PassedInput {
  port: string;
  input: number;
}

/**
 * One input a combining node could not use, such as a file that does not decode. The node carries
 * on with the rest, and the engine lists this one as failed.
 */
export interface FailedInput {
  failed: number;
  reason: unknown;
}

export type NodeResult = NodeOutput | PassedInput | FailedInput;

export interface NodeWarning {
  code: string;
  message: string;
}

/** A record a node reports about an item, shown in the Studio (Inspect, Compare). */
export interface NodeRecord {
  name: string;
  fields: Record<string, string | number | boolean | null>;
}

export interface OutputSink {
  /**
   * Saves the final bytes of an item for delivery. The engine adds `source`, the index of the
   * source item the bytes came from, so nodes leave it out.
   */
  write: (nodeId: string, name: string, bytes: Uint8Array, source?: number) => Promise<void>;
}

export interface NodeContext {
  nodeId: string;
  signal: AbortSignal;
  services: EngineServices;
  warn: (warning: NodeWarning) => void;
  record: (record: NodeRecord) => void;
}

/** Heavy dependencies a node may use. Injected so tests and workers choose adapters. */
export interface EngineServices {
  codecs?: unknown;
  /** Draws text for Text Watermark and Contact Sheet. A TextRenderer, set by the host. */
  text?: unknown;
  output?: OutputSink;
}

/** How a node runs, which only an engine needs. Its catalogue entry says what it is. */
export interface NodeBehaviour<S extends Record<string, unknown> = Record<string, unknown>> {
  /** Bump when output for the same settings changes, so step caches are invalidated. */
  version: number;
  /**
   * Predicts outputs from meta alone, for estimates. Returns null when the route needs pixels.
   * A combining node that passes items on by reference predicts where one item leaves.
   */
  simulate?: (settings: S, meta: ItemMeta) => { port: string; meta: ItemMeta }[] | null;
  /**
   * Rough cost of processing one item, in milliseconds on one core, excluding decoding. The
   * estimate adds a decode when `needsPixels` is true and the item is not decoded yet.
   */
  cost?: (settings: S, meta: ItemMeta, state: { encoded: boolean }) => NodeCost;
  /** Per-item nodes return NodeOutput items; combining nodes may also pass inputs on. */
  run: (input: NodeInput, settings: S, context: NodeContext) => Promise<NodeResult[]>;
}

/** A node type the engine can run: its catalogue entry from the format and its behaviour. */
export type NodeDefinition<S extends Record<string, unknown> = Record<string, unknown>> = NodeCatalogueEntry<S> &
  NodeBehaviour<S>;

export interface NodeCost {
  ms: number;
  encodes: number;
  needsPixels: boolean;
}

export type NodeInput = { mode: "each"; item: Item } | { mode: "all"; items: AsyncIterable<Item>; count: number };

export type AnyNodeDefinition = NodeDefinition<Record<string, unknown>>;

/** The node types an engine can run. A node catalogue too, so files are checked against it. */
export interface NodeRegistry {
  get: (type: string) => AnyNodeDefinition | undefined;
  list: () => AnyNodeDefinition[];
}

/** Per-kind rules the engine needs to store and measure items without knowing their payloads. */
export interface ItemKindHandler {
  /** Returns the payload to store, dropping anything that can be rebuilt (decoded pixels). */
  storable: (payload: unknown) => unknown;
  /** Bytes the item holds in memory. Drives the worker pool size. */
  memoryBytes: (item: Item) => number;
}

export type ItemStatus = "processed" | "cached" | "skipped" | "failed";

export type RunEvent =
  | { type: "run-started"; runId: string; itemCount: number }
  | {
      type: "node-item";
      nodeId: string;
      /** Index of the source item this item came from. Absent after combining nodes. */
      source?: number;
      status: ItemStatus;
      bytesIn?: number;
      bytesOut?: number;
      ms: number;
      error?: string;
      /** The kind of failure, without anything of its message. Set with `error`. */
      code?: string;
      /** Set when `error` is a bug or a broken environment rather than an expected failure. */
      fault?: Fault;
      /** The node ran again to rebuild a result deleted from the step cache. */
      recomputed?: boolean;
    }
  | {
      type: "connection-item";
      connectionId: string;
      format: ItemFormat;
      bytes?: number;
      sourceBytes?: number;
    }
  | { type: "node-record"; nodeId: string; source?: number; record: NodeRecord }
  | { type: "node-warning"; nodeId: string; source?: number; warning: NodeWarning }
  | { type: "item-finished"; index: number }
  | { type: "delivery-ready"; nodeId: string; delivery: Delivery }
  | { type: "run-finished"; runId: string; status: RunStatus; ms: number };

export type RunStatus = "complete" | "cancelled" | "failed";

export interface DeliveryFile {
  name: string;
  size: number;
  /** Index of the source item the file came from. Absent after combining nodes. */
  source?: number;
}

export interface Delivery {
  nodeId: string;
  files: DeliveryFile[];
  bytes: number;
  /** Files written into a folder under a numbered name, because theirs was taken. */
  renamed?: number;
  /** The ZIP, backed by storage. Absent when the output store only lists files. */
  archive?: Blob;
}
