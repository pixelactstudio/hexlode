/**
 * Error tracking and logs for a server, both sent to PostHog. Exceptions go through posthog-node,
 * logs through the OTLP sender. Nothing personal leaves: one fixed distinct id per service, no
 * person profile, no GeoIP, and callers pass only ids, routes, statuses and codes. Without a key
 * everything is off.
 */
import { PostHog } from "posthog-node";

import {
  EXCEPTION_BATCH_MAX,
  EXCEPTION_FLUSH_INTERVAL_MS,
  EXCEPTION_QUEUE_MAX,
  REQUEST_TIMEOUT_MS,
  SHUTDOWN_FLUSH_TIMEOUT_MS,
} from "./constants";
import { createLogSender, type LogSender } from "./log-sender";
import type { ExceptionProperties, LogRecord, ServerReportsSettings } from "./types";
import { parseServerReportsSettings } from "./validators";

/** The part of an event `before_send` reads. */
export interface ExceptionEvent {
  event: string;
  properties?: Record<string, unknown>;
}

/** The posthog-node options this module sets. */
export interface ExceptionClientOptions {
  host: string;
  flushAt: number;
  flushInterval: number;
  maxBatchSize: number;
  maxQueueSize: number;
  requestTimeout: number;
  fetchRetryCount: number;
  disableGeoip: boolean;
  enableExceptionAutocapture: boolean;
  before_send: <T extends ExceptionEvent>(event: T) => T | null;
}

/** The part of posthog-node this module uses. */
export interface ExceptionClient {
  captureException: (error: unknown, distinctId?: string, properties?: Record<string, unknown>) => void;
  flush: () => Promise<void>;
  shutdown: (timeoutMs?: number) => Promise<void>;
}

export interface ServerReportsOptions {
  /** Rewrites exception messages before they leave, such as removing file names. */
  scrubMessage?: (message: string) => string;
  /** Replaces posthog-node, for tests. */
  createClient?: (key: string, options: ExceptionClientOptions) => ExceptionClient;
  /** Replaces fetch for the log sender, for tests. */
  fetch?: typeof globalThis.fetch;
}

export interface ServerReports {
  enabled: boolean;
  /** Reports an exception to PostHog error tracking. Never throws. */
  captureException: (error: unknown, properties?: ExceptionProperties) => void;
  /** Queues a log record for PostHog Logs. Never throws. */
  log: (record: LogRecord) => void;
  /** Sends everything queued. Never rejects. */
  flush: () => Promise<void>;
  /** Sends what is left and stops, within the shutdown timeout. Never rejects. */
  shutdown: () => Promise<void>;
}

const OFF: ServerReports = {
  enabled: false,
  captureException: () => undefined,
  log: () => undefined,
  flush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Runs `scrub` on every exception value and every message property of a `$exception` event. */
export function scrubExceptionEvent<T extends ExceptionEvent>(event: T, scrub: (text: string) => string): T {
  if (event.event !== "$exception" || !event.properties) return event;
  const properties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event.properties)) {
    if (key === "$exception_list" && Array.isArray(value)) {
      properties[key] = value.map((entry: unknown) =>
        isRecord(entry) && typeof entry.value === "string" ? { ...entry, value: scrub(entry.value) } : entry,
      );
    } else if (/message/i.test(key) && typeof value === "string") {
      properties[key] = scrub(value);
    } else {
      properties[key] = value;
    }
  }
  return { ...event, properties };
}

function settle(promise: () => Promise<unknown>): Promise<void> {
  try {
    return promise().then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return Promise.resolve();
  }
}

function withTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
    if (typeof timer === "object") timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function createServerReports(
  rawSettings: ServerReportsSettings,
  options: ServerReportsOptions = {},
): ServerReports {
  const settings = parseServerReportsSettings(rawSettings);
  if (!settings) return OFF;
  const { key, host, service, version, environment } = settings;
  const scrub = options.scrubMessage ?? ((message: string) => message);
  const createClient = options.createClient ?? ((clientKey, clientOptions) => new PostHog(clientKey, clientOptions));

  let client: ExceptionClient | undefined;
  try {
    client = createClient(key, {
      host,
      flushAt: EXCEPTION_BATCH_MAX,
      flushInterval: EXCEPTION_FLUSH_INTERVAL_MS,
      maxBatchSize: EXCEPTION_BATCH_MAX,
      maxQueueSize: EXCEPTION_QUEUE_MAX,
      requestTimeout: REQUEST_TIMEOUT_MS,
      fetchRetryCount: 1,
      disableGeoip: true,
      // Callers report errors themselves, so the process's own handlers stay as they are.
      enableExceptionAutocapture: false,
      before_send: (event) => scrubExceptionEvent(event, scrub),
    });
  } catch {
    client = undefined;
  }

  const logs: LogSender = createLogSender({ key, host, service, version, environment, fetch: options.fetch });
  const labels = {
    $process_person_profile: false,
    service,
    ...(version ? { app_version: version } : {}),
    ...(environment ? { environment } : {}),
  };

  return {
    enabled: true,
    captureException(error, properties = {}) {
      try {
        // A fixed id per service: the reports describe the server, never a visitor.
        client?.captureException(error, service, { ...labels, ...properties });
      } catch {
        // Reporting must never break the request it describes.
      }
    },
    log: (record) => logs.log(record),
    async flush() {
      await Promise.all([logs.flush(), client ? settle(() => client.flush()) : undefined]);
    },
    async shutdown() {
      await withTimeout(
        Promise.all([
          logs.shutdown(),
          client ? settle(() => client.shutdown(SHUTDOWN_FLUSH_TIMEOUT_MS)) : undefined,
        ]).then(() => undefined),
        SHUTDOWN_FLUSH_TIMEOUT_MS,
      );
    },
  };
}
