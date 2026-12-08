import { z } from "../lib/zod";

import { API_KEY_EXPIRY_DAYS_MAX, API_KEY_EXPIRY_DAYS_MIN, API_KEY_NAME_MAX_LENGTH } from "../constants";

export const ApiKeyParamsSchema = z
  .object({
    keyId: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/)
      .openapi({ param: { name: "keyId", in: "path" } }),
  })
  .strict();

export const CreateApiKeyBodySchema = z
  .object({
    name: z.string().trim().min(1).max(API_KEY_NAME_MAX_LENGTH).openapi({ example: "Build server" }),
    expiresInDays: z
      .number()
      .int()
      .min(API_KEY_EXPIRY_DAYS_MIN)
      .max(API_KEY_EXPIRY_DAYS_MAX)
      .nullable()
      .default(null)
      .openapi({
        description: "Days until the key stops working; null keeps it until it is revoked.",
      }),
  })
  .strict()
  .openapi("CreateApiKeyBody");

export type CreateApiKeyBody = z.infer<typeof CreateApiKeyBodySchema>;
