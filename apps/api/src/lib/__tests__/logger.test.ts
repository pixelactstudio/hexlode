import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { LogRecord } from "@hexlode/server-reports";

import { createLogger } from "../logger";

describe("logger", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes one JSON line and hands the same record to PostHog Logs", () => {
    const written = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const records: LogRecord[] = [];
    const logger = createLogger((record) => records.push(record));
    logger.warn("rate_limit_sweep_failed", { errorName: "Error", attempt: 2, missing: undefined });
    expect(JSON.parse(String(written.mock.calls[0]?.[0]))).toMatchObject({
      level: "warn",
      event: "rate_limit_sweep_failed",
      errorName: "Error",
      attempt: 2,
    });
    expect(records).toEqual([
      {
        level: "warn",
        body: "rate_limit_sweep_failed",
        attributes: { errorName: "Error", attempt: 2, missing: undefined },
      },
    ]);
  });

  it("keeps writing when the forwarder throws", () => {
    const written = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const logger = createLogger(() => {
      throw new Error("broken");
    });
    expect(() => logger.info("request", { status: 200 })).not.toThrow();
    expect(written).toHaveBeenCalledTimes(1);
  });
});
