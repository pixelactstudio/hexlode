import { z } from "@hono/zod-openapi";

/** Every error the API answers with: a stable machine code, a sentence for people, optional details. */
export const ErrorResponseSchema = z
  .object({
    error: z
      .object({
        code: z.string(),
        message: z.string(),
        details: z.unknown().optional(),
      })
      .strict(),
  })
  .strict()
  .openapi("ErrorResponse", {
    example: { error: { code: "VALIDATION_FAILED", message: "Validation failed" } },
  });

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
