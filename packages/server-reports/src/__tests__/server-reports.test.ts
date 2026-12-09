import { describe, expect, it, vi } from "vite-plus/test";

import { EXCEPTION_BATCH_MAX, EXCEPTION_QUEUE_MAX, REQUEST_TIMEOUT_MS } from "../constants";
import { createServerReports, type ExceptionClient, type ExceptionClientOptions } from "../server-reports";

interface CapturedException {
  error: unknown;
  distinctId: string | undefined;
  properties: Record<string, unknown> | undefined;
}

function fakeClient(overrides: Partial<ExceptionClient> = {}) {
  const created: { key: string; options: ExceptionClientOptions }[] = [];
  const captured: CapturedException[] = [];
  const client: ExceptionClient = {
    captureException: (error, distinctId, properties) => {
      captured.push({ error, distinctId, properties });
    },
    flush: vi.fn(() => Promise.resolve()),
    shutdown: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
  const createClient = (key: string, options: ExceptionClientOptions) => {
    created.push({ key, options });
    return client;
  };
  return { created, captured, client, createClient };
}

const settings = {
  key: "phc_test",
  host: "https://eu.i.posthog.com",
  service: "hexlode-web",
  version: "1.4.0",
  environment: "production",
};

function okFetch() {
  return vi.fn(() => Promise.resolve(new Response(null))) as unknown as typeof globalThis.fetch;
}

/** The item a test expects at `index`, failing the test when it is missing. */
function itemAt<T>(items: readonly T[], index = 0): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Expected an item at index ${index}`);
  return item;
}

describe("server reports", () => {
  it("is off without a key: no client, no requests, nothing thrown", async () => {
    const posthog = fakeClient();
    const fetch = okFetch();
    const reports = createServerReports({ service: "hexlode-api" }, { createClient: posthog.createClient, fetch });
    expect(reports.enabled).toBe(false);
    reports.captureException(new Error("x"));
    reports.log({ level: "error", body: "x" });
    await reports.flush();
    await reports.shutdown();
    expect(posthog.created).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is off when the key is blank, and falls back to the US host when the host is not a URL", () => {
    const posthog = fakeClient();
    expect(createServerReports({ ...settings, key: " " }, { createClient: posthog.createClient }).enabled).toBe(false);
    createServerReports({ ...settings, host: "not a url" }, { createClient: posthog.createClient, fetch: okFetch() });
    expect(itemAt(posthog.created).options.host).toBe("https://us.i.posthog.com");
  });

  it("starts posthog-node with a bounded queue and batch, a timeout, and no GeoIP", () => {
    const posthog = fakeClient();
    createServerReports(settings, { createClient: posthog.createClient, fetch: okFetch() });
    expect(posthog.created).toHaveLength(1);
    const { key, options } = itemAt(posthog.created);
    expect(key).toBe("phc_test");
    expect(options).toMatchObject({
      host: "https://eu.i.posthog.com",
      flushAt: EXCEPTION_BATCH_MAX,
      maxBatchSize: EXCEPTION_BATCH_MAX,
      maxQueueSize: EXCEPTION_QUEUE_MAX,
      requestTimeout: REQUEST_TIMEOUT_MS,
      disableGeoip: true,
      enableExceptionAutocapture: false,
    });
  });

  it("sends exceptions without a person: a fixed service id, no person profile, labelled with version and environment", () => {
    const posthog = fakeClient();
    const reports = createServerReports(settings, { createClient: posthog.createClient, fetch: okFetch() });
    const error = new TypeError("x is undefined");
    reports.captureException(error, { route: "/v1/runs", status: 500 });
    expect(posthog.captured).toEqual([
      {
        error,
        distinctId: "hexlode-web",
        properties: {
          $process_person_profile: false,
          service: "hexlode-web",
          app_version: "1.4.0",
          environment: "production",
          route: "/v1/runs",
          status: 500,
        },
      },
    ]);
  });

  it("never throws into the caller when posthog-node does", async () => {
    const posthog = fakeClient({
      captureException: () => {
        throw new Error("broken");
      },
      flush: () => Promise.reject(new Error("broken")),
      shutdown: () => Promise.reject(new Error("broken")),
    });
    const reports = createServerReports(settings, { createClient: posthog.createClient, fetch: okFetch() });
    expect(() => reports.captureException(new Error("x"))).not.toThrow();
    await expect(reports.flush()).resolves.toBeUndefined();
    await expect(reports.shutdown()).resolves.toBeUndefined();
  });

  it("scrubs exception messages in every exception entry and message property before sending", () => {
    const posthog = fakeClient();
    createServerReports(settings, {
      createClient: posthog.createClient,
      fetch: okFetch(),
      scrubMessage: (message) => message.replaceAll("secret.jpg", "[file]"),
    });
    const beforeSend = itemAt(posthog.created).options.before_send;
    const event = {
      event: "$exception",
      distinctId: "hexlode-web",
      properties: {
        $exception_list: [
          { type: "Error", value: "Could not read secret.jpg", stacktrace: { frames: [{ filename: "a.js" }] } },
          { type: "Error", value: "Caused by secret.jpg" },
        ],
        $exception_message: "Could not read secret.jpg",
        route: "/tools/secret.jpg",
      },
    };
    expect(beforeSend(event)).toEqual({
      ...event,
      properties: {
        $exception_list: [
          { type: "Error", value: "Could not read [file]", stacktrace: { frames: [{ filename: "a.js" }] } },
          { type: "Error", value: "Caused by [file]" },
        ],
        $exception_message: "Could not read [file]",
        route: "/tools/secret.jpg",
      },
    });
    const pageview = { event: "other", distinctId: "x", properties: { message: "secret.jpg" } };
    expect(beforeSend(pageview)).toBe(pageview);
  });

  it("ships logs to PostHog Logs under the service, and flushes and shuts both senders down", async () => {
    const posthog = fakeClient();
    const fetch = okFetch();
    const reports = createServerReports(settings, { createClient: posthog.createClient, fetch });
    reports.log({ level: "info", body: "request", attributes: { status: 200 } });
    await reports.flush();
    expect(fetch).toHaveBeenCalledWith(
      "https://eu.i.posthog.com/i/v1/logs",
      expect.objectContaining({ method: "POST" }),
    );
    expect(posthog.client.flush).toHaveBeenCalled();
    await reports.shutdown();
    expect(posthog.client.shutdown).toHaveBeenCalled();
  });
});
