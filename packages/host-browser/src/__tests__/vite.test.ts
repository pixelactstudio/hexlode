import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ENGINE_BUILD } from "@hexlode/core/engine";
import { describe, expect, it } from "vite-plus/test";

import { coreDirectory, engineBuildId, ENGINE_OPTIMIZE_DEPS, JSQUASH_PACKAGES } from "#/vite";

const versionIn = (directory: string) =>
  (JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as { version: string }).version;

/** A codec's version as core, which depends on it, has it installed. */
const codecVersion = (name: string) => versionIn(join(coreDirectory(), "node_modules", name));

describe("engine build id", () => {
  it("names the app version and the codec versions of the engine", () => {
    const build = engineBuildId();
    expect(build).toContain(`hexlode@${versionIn(".")}`);
    expect(build).toContain(`@jsquash/avif@${codecVersion("@jsquash/avif")}`);
    expect(build).toContain(`@jsquash/jpeg@${codecVersion("@jsquash/jpeg")}`);
    expect(build).toContain(`libheif-js@${codecVersion("libheif-js")}`);
  });

  it("reaches the engine through the build plugin", () => {
    expect(ENGINE_BUILD).toBe(engineBuildId());
  });
});

describe("dependency options", () => {
  it("leave every jSquash codec of core out of pre-bundling", () => {
    const core = JSON.parse(readFileSync(join(coreDirectory(), "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    const codecs = Object.keys(core.dependencies).filter((name) => name.startsWith("@jsquash/"));
    expect([...JSQUASH_PACKAGES].toSorted()).toEqual(codecs.toSorted());
    expect(ENGINE_OPTIMIZE_DEPS.exclude).toEqual(JSQUASH_PACKAGES);
  });
});
