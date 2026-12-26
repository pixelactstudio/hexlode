import { describe, expect, it } from "vite-plus/test";

import { buildPublicConfig } from "#/features/usage/build-config";

const build = { packageVersion: "1.4.0", production: true };
const pages = { CF_PAGES: "1", CF_PAGES_COMMIT_SHA: "0123456789abcdef" };

describe("the settings a build carries", () => {
  it("names a Pages build after the web app's version and the commit", () => {
    expect(buildPublicConfig({ ...pages, CF_PAGES_BRANCH: "main" }, build)).toEqual({
      appVersion: "1.4.0+0123456",
      environment: "production",
    });
  });

  it("keeps a Pages preview out of production, told or not", () => {
    expect(buildPublicConfig({ ...pages, CF_PAGES_BRANCH: "feat/x" }, build).environment).toBe("preview");
    expect(
      buildPublicConfig({ ...pages, CF_PAGES_BRANCH: "main", HEXLODE_ENVIRONMENT: "preview" }, build).environment,
    ).toBe("preview");
  });

  it("takes the version it is given, as the Docker image is, and sends nothing without a key", () => {
    expect(buildPublicConfig({ HEXLODE_VERSION: "sha-abc1234" }, build)).toEqual({
      appVersion: "sha-abc1234",
      environment: "production",
    });
    expect(buildPublicConfig({}, { ...build, production: false }).environment).toBe("development");
  });
});
