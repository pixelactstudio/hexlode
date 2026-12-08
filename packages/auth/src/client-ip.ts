import { isIP } from "node:net";

/** Headers a trusted reverse proxy sets to the caller's address. */
export const CLIENT_IP_HEADERS = ["cf-connecting-ip", "x-forwarded-for", "x-real-ip"] as const;

export type ClientIpHeader = (typeof CLIENT_IP_HEADERS)[number];

/** Proxies in front of the API that append to `x-forwarded-for`, by default only the nearest one. */
export const DEFAULT_TRUSTED_PROXIES = 1;
export const MAX_TRUSTED_PROXIES = 10;

/**
 * The header the API sets to the address it resolved before handing a request to Better Auth,
 * after dropping any copy the client sent, so Better Auth counts and records the same address.
 */
export const RESOLVED_CLIENT_IP_HEADER = "x-hexlode-client-ip";

/**
 * Reads the caller's address from the proxy header the deployment trusts. Each proxy appends the
 * address it received the request from to `x-forwarded-for`, and anything left of that came from
 * the client, so the caller is the entry `trustedProxies` from the right. The other headers hold
 * one address, which the proxy overwrites. Anything that is not an IP address is ignored.
 */
export function readClientIp(
  headers: Headers,
  header: ClientIpHeader,
  trustedProxies: number = DEFAULT_TRUSTED_PROXIES,
): string | null {
  const raw = headers.get(header);
  if (!raw) return null;
  let candidate: string | undefined;
  if (header === "x-forwarded-for") {
    const chain = raw.split(",").map((entry) => entry.trim());
    candidate = trustedProxies >= 1 ? chain[chain.length - trustedProxies] : undefined;
  } else {
    candidate = raw.trim();
  }
  if (!candidate || isIP(candidate) === 0) return null;
  return candidate;
}
