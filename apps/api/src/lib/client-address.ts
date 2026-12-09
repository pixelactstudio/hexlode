import { isIP } from "node:net";

const IPV6_GROUPS = 8;
/** One network gets one /64, so the address limit counts IPv6 callers by their first four groups. */
const IPV6_NETWORK_GROUPS = 4;

/** The eight 16-bit groups of an IPv6 address that `isIP` accepted. */
function ipv6Groups(address: string): number[] {
  let head = address;
  const tail: number[] = [];
  const lastColon = address.lastIndexOf(":");
  const last = address.slice(lastColon + 1);
  if (last.includes(".")) {
    const [a = 0, b = 0, c = 0, d = 0] = last.split(".").map(Number);
    tail.push((a << 8) | b, (c << 8) | d);
    head = address.slice(0, lastColon + 1);
    if (!head.endsWith("::")) head = head.slice(0, -1);
  }
  const [left = "", right] = head.split("::");
  const leftGroups = left ? left.split(":") : [];
  const rightGroups = right ? right.split(":") : [];
  const missing = right === undefined ? 0 : IPV6_GROUPS - tail.length - leftGroups.length - rightGroups.length;
  return [
    ...leftGroups.map((group) => Number.parseInt(group, 16)),
    ...Array.from({ length: missing }, () => 0),
    ...rightGroups.map((group) => Number.parseInt(group, 16)),
    ...tail,
  ];
}

function isIpv4Mapped(groups: number[]) {
  return groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
}

/**
 * The address the per-address limit counts a caller under. An IPv4 address counts alone, and an
 * IPv6 address by its /64 network, since one host usually gets a whole /64 and could otherwise
 * use a fresh address for every request. Anything that is not an address passes through.
 */
export function rateLimitAddressOf(address: string): string {
  const bare = address.split("%")[0] ?? address;
  const version = isIP(bare);
  if (version === 4) return bare;
  if (version !== 6) return address;
  const groups = ipv6Groups(bare.toLowerCase());
  if (isIpv4Mapped(groups)) {
    const [high = 0, low = 0] = groups.slice(6);
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
  }
  return `${groups
    .slice(0, IPV6_NETWORK_GROUPS)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}
