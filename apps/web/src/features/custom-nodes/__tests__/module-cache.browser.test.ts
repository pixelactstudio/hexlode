import { describe, expect, it } from "vite-plus/test";
import { createIndexedDbModuleCache } from "#/features/custom-nodes/module-cache";

describe("createIndexedDbModuleCache", () => {
  it("keeps modules by SHA-256 across cache instances", async () => {
    const sha256 = crypto.randomUUID().replaceAll("-", "").padEnd(64, "0");
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    await createIndexedDbModuleCache().put(sha256, bytes);
    expect(await createIndexedDbModuleCache().get(sha256)).toEqual(bytes);
    expect(await createIndexedDbModuleCache().get("f".repeat(64))).toBeUndefined();
  });

  it("misses and drops writes where IndexedDB is unavailable", async () => {
    const cache = createIndexedDbModuleCache(null);
    await cache.put("a".repeat(64), new Uint8Array([1]));
    expect(await cache.get("a".repeat(64))).toBeUndefined();
  });
});
