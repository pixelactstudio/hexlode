import { describe, expect, it } from "vite-plus/test";

import { withMigrationSessionOptions } from "../migration-options";

describe("migration session options", () => {
  it("give up on a lock after ten seconds", () => {
    const url = new URL(withMigrationSessionOptions("postgres://hexlode:secret@db:5432/hexlode"));
    expect(url.searchParams.get("options")).toBe("-c lock_timeout=10s");
  });

  it("keep the address, credentials and other parameters", () => {
    const url = new URL(withMigrationSessionOptions("postgres://hexlode:secret@db:5432/hexlode?sslmode=require"));
    expect(url.host).toBe("db:5432");
    expect(url.username).toBe("hexlode");
    expect(url.password).toBe("secret");
    expect(url.pathname).toBe("/hexlode");
    expect(url.searchParams.get("sslmode")).toBe("require");
  });
});
