import { describe, expect, it, vi } from "vite-plus/test";

import type { ExceptionClient, ExceptionClientOptions } from "@hexlode/server-reports";

import { WITHHELD_MESSAGE } from "../../constants";
import { createApiReports } from "../reports";

function fakeClient() {
  const created: { key: string; options: ExceptionClientOptions }[] = [];
  const client: ExceptionClient = {
    captureException: vi.fn(),
    flush: () => Promise.resolve(),
    shutdown: () => Promise.resolve(),
  };
  return {
    created,
    client,
    createClient: (key: string, options: ExceptionClientOptions) => {
      created.push({ key, options });
      return client;
    },
  };
}

const env = { APP_REVISION: "abc1234", NODE_ENV: "production" as const, POSTHOG_HOST: "https://eu.i.posthog.com" };

describe("API reports", () => {
  it("are off without POSTHOG_KEY", () => {
    const posthog = fakeClient();
    expect(createApiReports({ ...env, POSTHOG_KEY: undefined }, posthog).enabled).toBe(false);
    expect(posthog.created).toHaveLength(0);
  });

  it("send exceptions under the API's name and revision, with their messages withheld", () => {
    const posthog = fakeClient();
    const fetch = vi.fn() as unknown as typeof globalThis.fetch;
    const reports = createApiReports({ ...env, POSTHOG_KEY: "phc_live" }, { ...posthog, fetch });
    expect(posthog.created[0]).toMatchObject({ key: "phc_live", options: { host: "https://eu.i.posthog.com" } });
    const error = new Error('duplicate key value violates unique constraint "user_email" (ada@example.com)');
    reports.captureException(error, { route: "/v1/keys" });
    expect(posthog.client.captureException).toHaveBeenCalledWith(error, "hexlode-api", {
      $process_person_profile: false,
      service: "hexlode-api",
      app_version: "abc1234",
      environment: "production",
      route: "/v1/keys",
    });
    const sent = posthog.created[0]?.options.before_send({
      event: "$exception",
      properties: { $exception_list: [{ type: "Error", value: error.message }] },
    });
    expect(sent?.properties?.$exception_list).toEqual([{ type: "Error", value: WITHHELD_MESSAGE }]);
  });
});
