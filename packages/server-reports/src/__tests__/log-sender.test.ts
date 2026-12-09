import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { LOG_ATTRIBUTE_VALUE_MAX_CHARS, LOG_BATCH_MAX, LOG_BODY_MAX_CHARS, LOG_QUEUE_MAX } from "../constants";
import { createLogSender, type LogSenderOptions } from "../log-sender";

interface SentRequest {
  url: string;
  headers: Record<string, string>;
  body: OtlpBody;
}

interface OtlpValue {
  stringValue?: string;
  intValue?: string;
  doubleValue?: number;
  boolValue?: boolean;
}

interface OtlpBody {
  resourceLogs: {
    resource: { attributes: { key: string; value: OtlpValue }[] };
    scopeLogs: {
      logRecords: {
        timeUnixNano: string;
        severityNumber: number;
        severityText: string;
        body: { stringValue: string };
        attributes: { key: string; value: OtlpValue }[];
      }[];
    }[];
  }[];
}

function recordingFetch(respond: () => Promise<Response> = () => Promise.resolve(new Response(null))) {
  const sent: SentRequest[] = [];
  const fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    sent.push({
      url: String(url),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)) as OtlpBody,
    });
    return respond();
  });
  return { sent, fetch: fetch as unknown as typeof globalThis.fetch };
}

function sender(overrides: Partial<LogSenderOptions> = {}) {
  return createLogSender({
    key: "phc_test",
    host: "https://eu.i.posthog.com",
    service: "hexlode-api",
    version: "1.4.0",
    environment: "production",
    flushIntervalMs: 60_000,
    ...overrides,
  });
}

function records(body: OtlpBody) {
  return body.resourceLogs.flatMap((resource) => resource.scopeLogs.flatMap((scope) => scope.logRecords));
}

function attributes(list: { key: string; value: OtlpValue }[]) {
  return Object.fromEntries(list.map(({ key, value }) => [key, value]));
}

/** The item a test expects at `index`, failing the test when it is missing. */
function itemAt<T>(items: readonly T[], index = 0): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Expected an item at index ${index}`);
  return item;
}

describe("log sender", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends records to PostHog's OTLP logs endpoint with the project key and service labels", async () => {
    const { sent, fetch } = recordingFetch();
    const logs = sender({ fetch });
    logs.log({ level: "warn", body: "rate_limit_sweep_failed", attributes: { errorName: "Error", attempt: 2 } });
    await logs.flush();

    expect(sent).toHaveLength(1);
    const request = itemAt(sent);
    expect(request.url).toBe("https://eu.i.posthog.com/i/v1/logs");
    expect(request.headers.authorization).toBe("Bearer phc_test");
    expect(request.headers["content-type"]).toBe("application/json");
    expect(attributes(itemAt(request.body.resourceLogs).resource.attributes)).toEqual({
      "service.name": { stringValue: "hexlode-api" },
      "service.version": { stringValue: "1.4.0" },
      "deployment.environment": { stringValue: "production" },
    });
    const record = itemAt(records(request.body));
    expect(record).toMatchObject({
      severityNumber: 13,
      severityText: "WARN",
      body: { stringValue: "rate_limit_sweep_failed" },
    });
    expect(record.timeUnixNano).toMatch(/^\d{19}$/);
    expect(attributes(record.attributes)).toEqual({
      errorName: { stringValue: "Error" },
      attempt: { intValue: "2" },
    });
  });

  it("maps each level to its OTLP severity", async () => {
    const { sent, fetch } = recordingFetch();
    const logs = sender({ fetch });
    for (const level of ["debug", "info", "warn", "error"] as const) logs.log({ level, body: level });
    await logs.flush();
    expect(records(itemAt(sent).body).map((record) => [record.severityText, record.severityNumber])).toEqual([
      ["DEBUG", 5],
      ["INFO", 9],
      ["WARN", 13],
      ["ERROR", 17],
    ]);
  });

  it("sends nothing when the queue is empty", async () => {
    const { sent, fetch } = recordingFetch();
    await sender({ fetch }).flush();
    expect(sent).toHaveLength(0);
  });

  it("splits a long queue into batches of the batch size", async () => {
    const { sent, fetch } = recordingFetch();
    const logs = sender({ fetch });
    for (let index = 0; index < LOG_BATCH_MAX * 2 + 1; index++) logs.log({ level: "info", body: `line ${index}` });
    await logs.flush();
    expect(sent.map((request) => records(request.body).length)).toEqual([LOG_BATCH_MAX, LOG_BATCH_MAX, 1]);
  });

  it("drops new records once the queue is full instead of growing", async () => {
    const { sent, fetch } = recordingFetch();
    const logs = sender({ fetch });
    for (let index = 0; index < LOG_QUEUE_MAX + 25; index++) logs.log({ level: "info", body: `line ${index}` });
    expect(logs.dropped()).toBe(25);
    await logs.flush();
    const bodies = sent.flatMap((request) => records(request.body).map((record) => record.body.stringValue));
    expect(bodies).toHaveLength(LOG_QUEUE_MAX);
    expect(bodies.at(-1)).toBe(`line ${LOG_QUEUE_MAX - 1}`);
  });

  it("cuts long bodies and attribute values, and keeps only text, numbers and booleans", async () => {
    const { sent, fetch } = recordingFetch();
    const logs = sender({ fetch });
    logs.log({
      level: "error",
      body: "x".repeat(LOG_BODY_MAX_CHARS + 100),
      attributes: { stack: "y".repeat(LOG_ATTRIBUTE_VALUE_MAX_CHARS + 5), ratio: 0.5, ok: false, missing: undefined },
    });
    await logs.flush();
    const record = itemAt(records(itemAt(sent).body));
    expect(record.body.stringValue).toHaveLength(LOG_BODY_MAX_CHARS);
    expect(attributes(record.attributes)).toEqual({
      stack: { stringValue: "y".repeat(LOG_ATTRIBUTE_VALUE_MAX_CHARS) },
      ratio: { doubleValue: 0.5 },
      ok: { boolValue: false },
    });
  });

  it("never throws into the caller when PostHog cannot be reached", async () => {
    const { fetch } = recordingFetch(() => Promise.reject(new TypeError("fetch failed")));
    const logs = sender({ fetch });
    logs.log({ level: "info", body: "hello" });
    await expect(logs.flush()).resolves.toBeUndefined();
  });

  it("gives up on a request that takes longer than the timeout", async () => {
    const fetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const logs = sender({ fetch: fetch as unknown as typeof globalThis.fetch, requestTimeoutMs: 20 });
    logs.log({ level: "info", body: "hello" });
    await expect(logs.flush()).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("flushes on its own once a batch fills up, and on its interval", async () => {
    vi.useFakeTimers();
    const { sent, fetch } = recordingFetch();
    const logs = sender({ fetch, flushIntervalMs: 1_000 });
    for (let index = 0; index < LOG_BATCH_MAX; index++) logs.log({ level: "info", body: "a" });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
    logs.log({ level: "info", body: "b" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toHaveLength(2);
    await logs.shutdown();
  });

  it("sends what is left on shutdown and accepts nothing after it", async () => {
    const { sent, fetch } = recordingFetch();
    const logs = sender({ fetch });
    logs.log({ level: "info", body: "last words" });
    await logs.shutdown();
    logs.log({ level: "info", body: "too late" });
    await logs.flush();
    expect(sent.flatMap((request) => records(request.body).map((record) => record.body.stringValue))).toEqual([
      "last words",
    ]);
  });
});
