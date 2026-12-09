import type { HubNode } from "@hexlode/api-contract/client";
import type { NamedPipeline } from "@hexlode/format";

import { webReadyPhotos } from "./fixtures";

export const GLOW_SHA = "c".repeat(64);

/** The web-ready-photos template with its Rotate step replaced by a custom node from the Hub. */
export function withCustomNode(sha256 = GLOW_SHA, listed = true): NamedPipeline {
  const named = webReadyPhotos();
  return {
    ...named,
    pipeline: {
      ...named.pipeline,
      nodes: named.pipeline.nodes.map((node) =>
        node.type === "rotate" ? { ...node, type: `custom:${sha256}`, settings: { amount: 0.5 } } : node,
      ),
    },
    ...(listed ? { requires: { customNodes: [{ id: "soft-glow@1.0.0", sha256 }] } } : {}),
  };
}

/** A custom node as the Hub returns it. */
export function hubNode(name: string, sha256 = GLOW_SHA): HubNode {
  return {
    sha256,
    name,
    version: "1.0.0",
    description: "Blurs the highlights.",
    manifest: {
      name,
      version: "1.0.0",
      description: "Blurs the highlights.",
      settings: { type: "object", properties: { amount: { type: "number", default: 0.5, minimum: 0, maximum: 1 } } },
    },
    manifestVerified: true,
    sizeBytes: 1024,
    owner: { id: "user-1", name: "Ada" },
    createdAt: "2026-12-01T10:00:00.000Z",
    archivedAt: null,
  };
}
