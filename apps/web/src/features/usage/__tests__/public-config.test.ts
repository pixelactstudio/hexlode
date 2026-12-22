import { describe, expect, it } from "vite-plus/test";

import { parsePublicConfig, parsePublicConfigJson } from "#/features/usage/validators";

describe("public config", () => {
  it("reads the PostHog settings from the server environment, and nothing else", () => {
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

  // Production leaves HEXLODE_ENVIRONMENT unset; another deployment of the same image may name itself.
  it("names the environment production in a production server unless told otherwise", () => {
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

  // The page carries the config so the browser can start PostHog before it hydrates.
  it("reads the config back from the page, dropping anything unexpected", () => {
    const config = {
      posthogKey: "phc_live",
      appVersion: "1.4.0",
      environment: "preview",
    };
    expect(parsePublicConfigJson(JSON.stringify({ ...config, extra: "x" }))).toEqual(config);
    expect(parsePublicConfigJson(JSON.stringify({ posthogHost: "not a url" }))).toEqual({});
    expect(parsePublicConfigJson("{broken")).toEqual({});
    expect(parsePublicConfigJson(null)).toEqual({});
  });
});
