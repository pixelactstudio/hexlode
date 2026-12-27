/**
 * The shapes of `support.json` and `case.json`, as `packages/conformance/README.md` describes them
 * and the native runner (`crates/hexlode-engine/tests/conformance.rs`) reads them. Unknown fields
 * are refused in the same places the native runner refuses them.
 */
import { z } from "zod";

const channel = z.number().int().min(0).max(255);
const size = z.number().int().min(0).max(0xffff_ffff);

export const nodeSupportSchema = z.strictObject({
  browser: z.boolean(),
  native: z.boolean(),
  reason: z.string().optional(),
});

export const supportSchema = z.object({
  version: z.literal(1),
  nodes: z.record(z.string(), nodeSupportSchema),
});

export type Support = z.infer<typeof supportSchema>;

const expectedMetadataSchema = z.strictObject({
  exif: z.boolean().optional(),
  xmp: z.boolean().optional(),
  icc: z.boolean().optional(),
  orientation: z.number().int().min(0).max(0xffff).optional(),
  gps: z.boolean().optional(),
  copyright: z.string().optional(),
  artist: z.string().optional(),
});

const expectedPixelSchema = z.strictObject({
  x: size,
  y: size,
  rgba: z.tuple([channel, channel, channel, channel]),
  tolerance: channel.default(0),
});

/** How a JPEG or PNG was written, read from its frame header or its IHDR chunk. */
const expectedEncodingSchema = z.strictObject({
  progressive: z.boolean().optional(),
  chroma: z.enum(["420", "444"]).optional(),
  interlaced: z.boolean().optional(),
});

/**
 * An image needs `width` and `height`. Data files and documents (`pdf`, `ico`, `json`, `text`) have
 * neither, and are checked from their bytes with `pages`, `entries`, `json` and `contains`.
 */
const expectedOutputSchema = z.strictObject({
  node: z.string(),
  path: z.string(),
  format: z.string(),
  width: size.optional(),
  height: size.optional(),
  metadata: expectedMetadataSchema.default({}),
  pixels: z.array(expectedPixelSchema).default([]),
  encoding: expectedEncodingSchema.default({}),
  maxBytes: z.number().int().min(0).optional(),
  pages: z.number().int().min(0).optional(),
  entries: z.array(z.tuple([size, size])).optional(),
  json: z.unknown().optional(),
  contains: z.array(z.string()).default([]),
});

export type ExpectedOutput = z.infer<typeof expectedOutputSchema>;

const expectedFailureSchema = z.strictObject({
  node: z.string(),
  code: z.string(),
});

export const caseSchema = z.strictObject({
  description: z.string().min(1),
  pipeline: z.string().min(1),
  inputs: z.array(z.strictObject({ fixture: z.string().min(1), name: z.string().min(1) })),
  expect: z.strictObject({
    status: z.string(),
    outputs: z.array(expectedOutputSchema),
    failures: z.array(expectedFailureSchema).default([]),
    warnings: z.array(z.string()).default([]),
  }),
});

export type Case = z.infer<typeof caseSchema>;
