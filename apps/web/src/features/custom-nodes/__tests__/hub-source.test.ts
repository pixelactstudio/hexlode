import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { customNodeModule } from "@hexlode/core/testing/wasm-modules";
import { createCustomNodeSource } from "#/features/custom-nodes/custom-node-source";
import { createHubCustomNodeSource } from "#/features/custom-nodes/hub-source";
import type { ModuleCache } from "#/features/custom-nodes/module-cache";

const MODULE = customNodeModule({ label: "hub-source" });
const SHA = createHash("sha256").update(MODULE).digest("hex");
const API = "https://api.hexlode.test";

function memoryCache(entries: [string, Uint8Array][] = []) {
  const stored = new Map(entries);
  const cache: ModuleCache = {
    get: async (sha256) => stored.get(sha256),
    put: async (sha256, bytes) => {
      stored.set(sha256, bytes);
    },
  };
  return { cache, stored };
}

/** A fetch that answers every request with these bytes and records what it was asked. */
function serving(body: Uint8Array | null, status = 200) {
  const requests: { url: string; init?: RequestInit }[] = [];
  const fetch = (async (url: URL | RequestInfo, init?: RequestInit) => {
    requests.push({ url: String(url), init });
    return new Response(body && new Blob([new Uint8Array(body)]), { status });
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

const refused = (code: string) => expect.objectContaining({ name: "CustomNodeError", code });

describe("createHubCustomNodeSource", () => {
  it("downloads a module by its SHA-256 without credentials and keeps it in the cache", async () => {
    const { cache, stored } = memoryCache();
    const { fetch, requests } = serving(MODULE);
    const source = createHubCustomNodeSource({ apiUrl: API, cache, fetch });

    const bytes = await source.load({ id: "invert", sha256: SHA });

    expect([...bytes]).toEqual([...MODULE]);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(`${API}/v1/hub/nodes/${SHA}/module`);
    expect(requests[0]?.init?.credentials).toBe("omit");
    expect(stored.get(SHA)).toEqual(bytes);
  });

  it("uses a cached module without downloading it", async () => {
    const { cache } = memoryCache([[SHA, MODULE]]);
    const { fetch, requests } = serving(null, 500);
    const source = createHubCustomNodeSource({ apiUrl: API, cache, fetch });
    expect(await source.load({ id: "invert", sha256: SHA })).toBe(MODULE);
    expect(requests).toHaveLength(0);
  });

  it("downloads again when the cached bytes do not match their hash", async () => {
    const { cache, stored } = memoryCache([[SHA, new Uint8Array([1, 2, 3])]]);
    const { fetch, requests } = serving(MODULE);
    const source = createHubCustomNodeSource({ apiUrl: API, cache, fetch });
    expect([...(await source.load({ id: "invert", sha256: SHA }))]).toEqual([...MODULE]);
    expect(requests).toHaveLength(1);
    expect(stored.get(SHA)).toEqual(MODULE);
  });

  it("refuses downloaded bytes that do not match the hash, and caches nothing", async () => {
    const { cache, stored } = memoryCache();
    const other = customNodeModule({ label: "other" });
    const source = createHubCustomNodeSource({ apiUrl: API, cache, fetch: serving(other).fetch });
    await expect(source.load({ id: "invert", sha256: SHA })).rejects.toEqual(refused("hash_mismatch"));
    expect(stored.size).toBe(0);
  });

  it("refuses modules over 4 MB while reading them", async () => {
    const source = createHubCustomNodeSource({
      apiUrl: API,
      fetch: serving(new Uint8Array(4 * 1024 * 1024 + 1)).fetch,
    });
    await expect(source.load({ id: "big", sha256: SHA })).rejects.toEqual(refused("module_too_large"));
  });

  it("says when the Hub does not have the module or fails", async () => {
    const missing = createHubCustomNodeSource({ apiUrl: API, fetch: serving(null, 404).fetch });
    await expect(missing.load({ id: "gone", sha256: SHA })).rejects.toThrow("This custom node is not on the Hub.");
    const failing = createHubCustomNodeSource({ apiUrl: API, fetch: serving(null, 503).fetch });
    await expect(failing.load({ id: "down", sha256: SHA })).rejects.toThrow(
      "The Hub could not send this custom node. Try again later.",
    );
  });

  it("refuses a malformed hash without asking the Hub", async () => {
    const { fetch, requests } = serving(MODULE);
    const source = createHubCustomNodeSource({ apiUrl: API, fetch });
    await expect(source.load({ id: "x", sha256: "../../etc" })).rejects.toEqual(refused("hash_mismatch"));
    expect(requests).toHaveLength(0);
  });
});

describe("createCustomNodeSource", () => {
  it("is off without an API and loads from the Hub with one", () => {
    expect(createCustomNodeSource("")).toBeNull();
    expect(createCustomNodeSource(API)?.load).toBeTypeOf("function");
  });
});
