/**
 * The contract every engine reads: item types, the pipeline a `.hexlode` file carries, and the node
 * catalogue. Plain data and pure functions, so it runs in browsers, Node and Bun alike.
 */
import type { z } from "zod";

export type ItemKind = "image" | "data" | "document";

export type ImageFormat = "jpeg" | "png" | "webp" | "avif" | "jxl" | "qoi" | "heic";
/** Image formats Hexlode can write. HEIC (HEIF with HEVC) is decoded but never encoded. */
export type EncodableFormat = Exclude<ImageFormat, "heic">;
export type DataFormat = "json" | "text";
/** Finished files Hexlode makes but does not edit further. */
export type DocumentFormat = "pdf" | "ico";
export type ItemFormat = ImageFormat | DataFormat | DocumentFormat;

/** `kind:format`, for example `image:png`. The unit of accepts and produces. */
export type ItemType = `${ItemKind}:${string}`;

/** The set of item types that can travel along a connection or that a node accepts. */
export type ItemTypeSet = ReadonlySet<ItemType>;

export interface PipelineNode {
  id: string;
  type: string;
  settings: Record<string, unknown>;
  position: { x: number; y: number };
}

export interface Connection {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
}

export interface Pipeline {
  nodes: PipelineNode[];
  connections: Connection[];
}

/** A setting of one node that people using the pipeline as a tool may change. */
export interface PinnedSetting {
  /** The id of a node in the pipeline. */
  node: string;
  /** A settings key of that node. */
  setting: string;
  /** What the tool calls the setting, instead of the node's own label for it. */
  label?: string;
}

/** How the pipeline shows as a tool: its title, a description and the settings it pins. */
export interface PipelineTool {
  title: string;
  description?: string;
  pinned: PinnedSetting[];
}

/** A WebAssembly module the pipeline runs as node type `custom:<sha256>`. */
export interface CustomNodeRequirement {
  /** Where the module is published, such as its Hub name. */
  id: string;
  /** SHA-256 of the module's bytes, in lowercase hex. */
  sha256: string;
}

/** What a pipeline needs besides the built-in nodes. */
export interface PipelineRequirements {
  customNodes: CustomNodeRequirement[];
}

/** A pipeline with the name it is saved and shared under, and what its file carries besides. */
export interface NamedPipeline {
  name: string;
  pipeline: Pipeline;
  tool?: PipelineTool;
  requires?: PipelineRequirements;
}

export type NodeCategory = "input" | "size" | "colour" | "overlay" | "metadata" | "output";

export interface Port {
  id: string;
  label: string;
}

/** `each` runs once per item. `all` waits for every upstream item and runs once. */
export type NodeMode = "each" | "all";

/**
 * A node type as every engine sees it: what it is called, what its settings are, which item types
 * enter it and which leave each of its ports. Engines add the behaviour.
 */
export interface NodeCatalogueEntry<S extends Record<string, unknown> = Record<string, unknown>> {
  type: string;
  label: string;
  category: NodeCategory;
  description: string;
  /** Nodes without an input start a pipeline (Files). */
  hasInput: boolean;
  mode: NodeMode;
  /** Output nodes and other nodes with side effects are never served from a step cache. */
  cacheable: boolean;
  /** Output nodes deliver the items they saved once no more items can arrive. */
  delivers?: boolean;
  /** Settings that hold text the user typed. Never sent to analytics. */
  privateSettings?: string[];
  /** The settings, with a default for every key. */
  schema: z.ZodType<S>;
  defaults: S;
  parseSettings: (value: unknown) => S;
  ports: (settings: S) => Port[];
  accepts: (settings: S) => ItemTypeSet;
  /** What leaves each port, given what enters the node (already narrowed to accepts). */
  produces: (settings: S, input: ItemTypeSet, port: string) => ItemTypeSet;
}

export type AnyNodeCatalogueEntry = NodeCatalogueEntry<Record<string, unknown>>;

/** Looks up node types. An engine's node registry is one too. */
export interface NodeCatalogue {
  get: (type: string) => AnyNodeCatalogueEntry | undefined;
  list: () => AnyNodeCatalogueEntry[];
}
