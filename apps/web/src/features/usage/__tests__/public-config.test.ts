import { describe, expect, it } from "vite-plus/test";

import { parsePublicConfig } from "#/features/usage/validators";

describe("public config", () => {
  it("reads the PostHog settings from the build's environment, and nothing else", () => {
    expect(
      parsePublicConfig({
        VITE_POSTHOG_KEY: "phc_live",
        VITE_POSTHOG_HOST: "https://eu.i.posthog.com",
        HEXLODE_VERSION: "1.4.0",
        HEXLODE_ENVIRONMENT: "preview",
        DATABASE_URL: "postgresql://secret@db/hexlode",
      }),
    ).toEqual({
      posthogKey: "phc_live",
      posthogHost: "https://eu.i.posthog.com",
      appVersion: "1.4.0",
      environment: "preview",
    });
  });

  // A self-hosted build leaves HEXLODE_ENVIRONMENT unset; a preview names itself.
  it("names the environment production in a production build unless told otherwise", () => {
    expect(parsePublicConfig({ NODE_ENV: "production" }).environment).toBe("production");
    expect(parsePublicConfig({ NODE_ENV: "development" }).environment).toBe("development");
    expect(parsePublicConfig({}).environment).toBe("development");
    expect(parsePublicConfig({ NODE_ENV: "production", HEXLODE_ENVIRONMENT: "Preview area!" }).environment).toBe(
      "production",
    );
  });

  it("leaves out settings that are empty or not valid", () => {
    expect(
      parsePublicConfig({
        VITE_POSTHOG_KEY: " ",
        VITE_POSTHOG_HOST: "not a url",
      }),
    ).toEqual({ environment: "development" });
  });
});
