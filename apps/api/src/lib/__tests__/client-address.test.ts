import { describe, expect, it } from "vite-plus/test";

import { rateLimitAddressOf } from "../client-address";

describe("rateLimitAddressOf", () => {
  it("keeps IPv4 addresses as they are", () => {
    expect(rateLimitAddressOf("198.51.100.7")).toBe("198.51.100.7");
  });

  it("counts IPv6 addresses by their /64 network, however they are written", () => {
    expect(rateLimitAddressOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(rateLimitAddressOf("2001:DB8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(rateLimitAddressOf("2001:0db8:0001:0002:0:0:0:ffff")).toBe("2001:db8:1:2::/64");
    expect(rateLimitAddressOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitAddressOf("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitAddressOf("2001:db8:1:3::1")).not.toBe(rateLimitAddressOf("2001:db8:1:2::1"));
  });

  it("counts an IPv4 address written as IPv6 as the IPv4 address", () => {
    expect(rateLimitAddressOf("::ffff:198.51.100.7")).toBe("198.51.100.7");
  });

  it("drops a zone index", () => {
    expect(rateLimitAddressOf("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });

  it("passes anything else through, such as the unknown client", () => {
    expect(rateLimitAddressOf("unknown")).toBe("unknown");
  });
});
