import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

/*
 * Zod with the `.openapi()` method, without `@hono/zod-openapi`. That package also exports the Hono
 * app class and so pulls Hono into every bundle that imports a schema; browsers import the schemas
 * through `@hexlode/api-contract/client` and need none of it. Both extend the same zod instance with
 * the same library, which skips the second call, so the API's OpenAPI document reads the metadata
 * either way.
 */
extendZodWithOpenApi(z);

export { z };
