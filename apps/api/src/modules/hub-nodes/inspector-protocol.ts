import { z } from "zod";

import { CUSTOM_NODE_ERROR_CODES } from "@hexlode/core/custom-nodes";
import { customNodeManifestSchema, SHA256_HEX } from "@hexlode/format";

/** What the inspector thread answers: the module's hash and manifest, or why it was refused. */
export const inspectorReplySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), sha256: z.string().regex(SHA256_HEX), manifest: customNodeManifestSchema }),
  z.object({ ok: z.literal(false), code: z.enum(CUSTOM_NODE_ERROR_CODES), message: z.string() }),
]);

export type InspectorReply = z.infer<typeof inspectorReplySchema>;
