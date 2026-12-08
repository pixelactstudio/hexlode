import { isIP } from "node:net";

/** Headers a trusted reverse proxy sets to the caller's address. */
export const CLIENT_IP_HEADERS = ["cf-connecting-ip", "x-forwarded-for", "x-real-ip"] as const;

export type ClientIpHeader = (typeof CLIENT_IP_HEADERS)[number];

/**
 * Reads the caller's address from the proxy header the deployment trusts. `x-forwarded-for` may
 * carry a chain; the first entry is the client. Anything that is not an IP address is ignored.
 */
export function readClientIp(headers: Headers, header: ClientIpHeader): string | null {
  const raw = headers.get(header);
  if (!raw) return null;
  const candidate = header === "x-forwarded-for" ? raw.split(",")[0]?.trim() : raw.trim();
  if (!candidate || isIP(candidate) === 0) return null;
  return candidate;
}
