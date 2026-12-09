import { z } from "../lib/zod";

const timestampSchema = z.iso.datetime({ offset: true });

export const ApiKeySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    start: z
      .string()
      .openapi({ description: "The first characters of the key, to tell keys apart.", example: "hxl_a1B2c3" }),
    createdAt: timestampSchema,
    expiresAt: timestampSchema.nullable(),
    lastUsedAt: timestampSchema.nullable(),
  })
  .strict()
  .openapi("ApiKey");

export const ApiKeyListSchema = z
  .object({ items: z.array(ApiKeySchema) })
  .strict()
  .openapi("ApiKeyList");

export const CreatedApiKeySchema = z
  .object({
    key: ApiKeySchema,
    plaintext: z.string().openapi({
      description: "The whole key. This is the only time the API shows it: store it now.",
    }),
  })
  .strict()
  .openapi("CreatedApiKey");

export const RevokedApiKeySchema = z
  .object({ id: z.string(), revoked: z.literal(true) })
  .strict()
  .openapi("RevokedApiKey");

export type ApiKey = z.infer<typeof ApiKeySchema>;
export type ApiKeyList = z.infer<typeof ApiKeyListSchema>;
export type CreatedApiKey = z.infer<typeof CreatedApiKeySchema>;
export type RevokedApiKey = z.infer<typeof RevokedApiKeySchema>;
