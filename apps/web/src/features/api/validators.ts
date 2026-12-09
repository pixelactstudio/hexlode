import { z } from "zod";

/** Whether the text is exactly an http or https origin. Never throws, whatever the text. */
function isOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (url.protocol === "https:" || url.protocol === "http:") && url.origin === value;
}

const originSchema = z.string().refine(isOrigin);

/**
 * Reads the API's address from a setting. Only an origin such as `https://api.hexlode.app` counts,
 * without a path or a trailing slash; anything else means no API.
 */
export function parseApiOrigin(value: unknown): string | undefined {
  const parsed = originSchema.safeParse(typeof value === "string" ? value.trim() : value);
  return parsed.success ? parsed.data : undefined;
}

/** Better Auth's session answer: the user, or null when nobody is signed in. Other fields are dropped. */
export const sessionResponseSchema = z
  .object({
    user: z.object({
      id: z.string().min(1),
      name: z.string(),
      email: z.string(),
      image: z.string().nullish(),
    }),
  })
  .nullable();

/** Better Auth answers its own errors as `{ code?, message }` rather than the API's envelope. */
export const authErrorSchema = z.object({
  code: z.string().min(1).max(80).optional(),
  message: z.string().min(1).max(500),
});
