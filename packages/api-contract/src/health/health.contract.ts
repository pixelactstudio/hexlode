import { z } from "@hono/zod-openapi";

import { defineContractRoute } from "../lib/contract-route";
import { OPENAPI_TAG_NAMES } from "../lib/openapi-tags";
import { jsonContent } from "../lib/responses";

export const HEALTH_STATUSES = ["ok", "unavailable"] as const;

export const HealthSchema = z
  .object({
    status: z.enum(HEALTH_STATUSES),
    database: z.enum(HEALTH_STATUSES),
    revision: z.string().openapi({ description: "The build the API runs." }),
  })
  .strict()
  .openapi("Health");

export type Health = z.infer<typeof HealthSchema>;

export const healthCheckRoute = defineContractRoute("/", {
  method: "get",
  path: "/health",
  tags: [OPENAPI_TAG_NAMES.health],
  summary: "Check health",
  description: "Answers 200 when the API can reach its database and 503 when it cannot.",
  operationId: "healthCheck",
  responses: {
    200: jsonContent(HealthSchema, "The API and its database answer"),
    503: jsonContent(HealthSchema, "The database does not answer"),
  },
});
