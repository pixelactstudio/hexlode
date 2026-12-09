/**
 * Sends log records to PostHog Logs as OTLP/HTTP JSON, the format PostHog ingests. A small sender
 * in place of the OpenTelemetry SDK: a capped queue, fixed-size batches, a timeout on every
 * request, and nothing thrown into the caller. Failed batches are dropped, not retried.
 */
import {
  LOG_ATTRIBUTE_VALUE_MAX_CHARS,
  LOG_ATTRIBUTES_MAX,
  LOG_BATCH_MAX,
  LOG_BODY_MAX_CHARS,
  LOG_FLUSH_INTERVAL_MS,
  LOG_QUEUE_MAX,
  LOGS_PATH,
  REQUEST_TIMEOUT_MS,
} from "./constants";
import type { LogAttributes, LogLevel, LogRecord } from "./types";

export interface LogSenderOptions {
  key: string;
  host: string;
  service: string;
  version?: string;
  environment?: string;
  flushIntervalMs?: number;
  requestTimeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}

export interface LogSender {
  /** Queues a record. Drops it when the queue is full or the sender has shut down. */
  log: (record: LogRecord) => void;
  /** Sends everything queued. Never rejects. */
  flush: () => Promise<void>;
  /** Stops the timer and sends what is left. Never rejects. */
  shutdown: () => Promise<void>;
  /** How many records were dropped because the queue was full. */
  dropped: () => number;
}

type OtlpValue = { stringValue: string } | { intValue: string } | { doubleValue: number } | { boolValue: boolean };

interface OtlpKeyValue {
  key: string;
  value: OtlpValue;
}

interface OtlpLogRecord {
  timeUnixNano: string;
  observedTimeUnixNano: string;
  severityNumber: number;
  severityText: string;
  body: { stringValue: string };
  attributes: OtlpKeyValue[];
}

const SEVERITY: Record<LogLevel, { text: string; number: number }> = {
  debug: { text: "DEBUG", number: 5 },
  info: { text: "INFO", number: 9 },
  warn: { text: "WARN", number: 13 },
  error: { text: "ERROR", number: 17 },
};

function toValue(value: unknown): OtlpValue | undefined {
  if (typeof value === "string") return { stringValue: value.slice(0, LOG_ATTRIBUTE_VALUE_MAX_CHARS) };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  return undefined;
}

function toKeyValues(attributes: LogAttributes = {}): OtlpKeyValue[] {
  const list: OtlpKeyValue[] = [];
  for (const [key, raw] of Object.entries(attributes)) {
    if (list.length >= LOG_ATTRIBUTES_MAX) break;
    const value = toValue(raw);
    if (value) list.push({ key, value });
  }
  return list;
}

function toOtlpRecord({ level, body, attributes }: LogRecord, now: number): OtlpLogRecord {
  const time = (BigInt(Math.round(now)) * 1_000_000n).toString();
  const severity = SEVERITY[level];
  return {
    timeUnixNano: time,
    observedTimeUnixNano: time,
    severityNumber: severity.number,
    severityText: severity.text,
    body: { stringValue: body.slice(0, LOG_BODY_MAX_CHARS) },
    attributes: toKeyValues(attributes),
  };
}

export function createLogSender(options: LogSenderOptions): LogSender {
  const send = options.fetch ?? globalThis.fetch;
  const url = new URL(LOGS_PATH, options.host).toString();
  const timeout = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const resource = {
    attributes: toKeyValues({
      "service.name": options.service,
      "service.version": options.version,
      "deployment.environment": options.environment,
    }),
  };
  const queue: OtlpLogRecord[] = [];
  let droppedCount = 0;
  let closed = false;
  let sending: Promise<void> | undefined;

  async function post(batch: OtlpLogRecord[]) {
    try {
      await send(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${options.key}` },
        body: JSON.stringify({
          resourceLogs: [{ resource, scopeLogs: [{ scope: { name: options.service }, logRecords: batch }] }],
        }),
        signal: AbortSignal.timeout(timeout),
      });
    } catch {
      // PostHog is away or slow. The batch is dropped; the app carries on.
    }
  }

  async function drain() {
    // Starts on the next microtask, so a burst of records logged together fills batches first.
    await Promise.resolve();
    while (queue.length > 0) await post(queue.splice(0, LOG_BATCH_MAX));
  }

  function flush(): Promise<void> {
    sending ??= drain().finally(() => {
      sending = undefined;
    });
    return sending;
  }

  const timer = setInterval(() => void flush(), options.flushIntervalMs ?? LOG_FLUSH_INTERVAL_MS);
  // The timer alone never keeps the process running. Under DOM types the handle is a number.
  if (typeof timer === "object") timer.unref();

  return {
    log(record) {
      if (closed) return;
      if (queue.length >= LOG_QUEUE_MAX) {
        droppedCount++;
        return;
      }
      try {
        queue.push(toOtlpRecord(record, Date.now()));
      } catch {
        return;
      }
      if (queue.length >= LOG_BATCH_MAX && !sending) void flush();
    },
    flush,
    async shutdown() {
      closed = true;
      clearInterval(timer);
      await flush();
    },
    dropped: () => droppedCount,
  };
}
