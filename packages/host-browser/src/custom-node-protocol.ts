/**
 * Messages between a host and the worker that runs one custom node call. Both sides validate what
 * they receive, and the worker is stopped after each call.
 */
import { customNodeManifestSchema, SHA256_HEX } from "@hexlode/format";
import { CUSTOM_NODE_ERROR_CODES } from "@hexlode/core/custom-nodes";
import { z } from "zod";

export const customNodeWorkerRequestSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("inspect"), bytes: z.instanceof(Uint8Array) }),
  z.object({
    type: z.literal("process"),
    module: z.instanceof(WebAssembly.Module),
    settings: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    data: z.instanceof(Uint8ClampedArray),
  }),
]);

export const customNodeWorkerResponseSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("inspected"), sha256: z.string().regex(SHA256_HEX), manifest: customNodeManifestSchema }),
  z.object({
    type: z.literal("processed"),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    data: z.instanceof(Uint8ClampedArray),
  }),
  z.object({ type: z.literal("failed"), code: z.enum(CUSTOM_NODE_ERROR_CODES), message: z.string() }),
]);

export type CustomNodeWorkerRequest = z.infer<typeof customNodeWorkerRequestSchema>;
export type CustomNodeWorkerResponse = z.infer<typeof customNodeWorkerResponseSchema>;
