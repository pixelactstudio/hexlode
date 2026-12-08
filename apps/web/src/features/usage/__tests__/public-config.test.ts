import { describe, expect, it } from "vite-plus/test";

import { parsePublicConfig, parsePublicConfigJson } from "#/features/usage/validators";

describe("public config", () => {
  it("reads the PostHog and Sentry settings from the server environment", () => {
    expect(
      parsePublicConfig({
        VITE_POSTHOG_KEY: "phc_live",
        VITE_POSTHOG_HOST: "https://eu.i.posthog.com",
        VITE_SENTRY_DSN: "https://key@o1.ingest.sentry.io/2",
        HEXLODE_VERSION: "1.4.0",
        HEXLODE_ENVIRONMENT: "staging",
        DATABASE_URL: "postgresql://secret@db/hexlode",
      }),
    ).toEqual({
      posthogKey: "phc_live",
      posthogHost: "https://eu.i.posthog.com",
      sentryDsn: "https://key@o1.ingest.sentry.io/2",
      appVersion: "1.4.0",
      environment: "staging",
    });
  });

  // Staging runs the same image with HEXLODE_ENVIRONMENT=staging; production leaves it unset.
  it("names the environment production in a production server unless told otherwise", () => {
    expect(parsePublicConfig({ NODE_ENV: "production" }).environment).toBe("production");
    expect(parsePublicConfig({ NODE_ENV: "development" }).environment).toBe("development");
    expect(parsePublicConfig({}).environment).toBe("development");
    expect(parsePublicConfig({ NODE_ENV: "production", HEXLODE_ENVIRONMENT: "Staging area!" }).environment).toBe(
      "production",
    );
  });

  it("leaves out settings that are empty or not valid", () => {
    expect(
      parsePublicConfig({
        VITE_POSTHOG_KEY: " ",
        VITE_POSTHOG_HOST: "not a url",
        VITE_SENTRY_DSN: "",
      }),
    ).toEqual({ environment: "development" });
  });

  // The page carries the config so the browser can start Sentry before it hydrates.
  it("reads the config back from the page, dropping anything unexpected", () => {
    const config = {
      posthogKey: "phc_live",
      sentryDsn: "https://key@o1.ingest.sentry.io/2",
      appVersion: "1.4.0",
      environment: "staging",
    };
    expect(parsePublicConfigJson(JSON.stringify({ ...config, extra: "x" }))).toEqual(config);
    expect(parsePublicConfigJson(JSON.stringify({ sentryDsn: "not a url" }))).toEqual({});
    expect(parsePublicConfigJson("{broken")).toEqual({});
    expect(parsePublicConfigJson(null)).toEqual({});
  });

  // Without VITE_API_URL the Hub, accounts and sign-in stay hidden, so only an origin counts.
  it("reads the API origin, and leaves it out when it is not an origin", () => {
    expect(parsePublicConfig({ VITE_API_URL: "https://api.hexlode.app" }).apiUrl).toBe("https://api.hexlode.app");
    for (const value of ["https://api.hexlode.app/", "https://api.hexlode.app/v1", "ftp://x.y", "api", ""]) {
      expect(parsePublicConfig({ VITE_API_URL: value })).not.toHaveProperty("apiUrl");
    }
    expect(parsePublicConfigJson(JSON.stringify({ apiUrl: "http://localhost:8787" }))).toEqual({
      apiUrl: "http://localhost:8787",
    });
    expect(parsePublicConfigJson(JSON.stringify({ apiUrl: "javascript:alert(1)" }))).toEqual({});
  });
});
