import { describe, expect, it, vi } from "vite-plus/test";

import { forwardConsole, type ConsoleLike } from "../console";
import type { LogRecord } from "../types";

function fakeConsole() {
  return { log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("forwardConsole", () => {
  it("forwards log, info, warn and error as log records and still prints them", () => {
    const target = fakeConsole();
    const printed = { ...target };
    const records: LogRecord[] = [];
    forwardConsole(target, (record) => records.push(record));
    target.log("started on port %d", 3000);
    target.info("ready");
    target.warn("slow", { ms: 12 });
    target.error(new Error("boom"));
    target.debug("not forwarded");

    expect(records.map(({ level, body }) => [level, body.split("\n")[0]])).toEqual([
      ["info", "started on port 3000"],
      ["info", "ready"],
      ["warn", "slow { ms: 12 }"],
      ["error", "Error: boom"],
    ]);
    expect(records[0]?.attributes).toEqual({ "log.source": "console.log" });
    expect(printed.log).toHaveBeenCalledWith("started on port %d", 3000);
    expect(printed.error).toHaveBeenCalledTimes(1);
    expect(printed.debug).toHaveBeenCalledWith("not forwarded");
  });

  it("scrubs each body before forwarding it", () => {
    const target = fakeConsole();
    const records: LogRecord[] = [];
    forwardConsole(target, (record) => records.push(record), { scrub: (text) => text.replace("cat.png", "[file]") });
    target.warn("Could not read cat.png");
    expect(records[0]?.body).toBe("Could not read [file]");
  });

  it("leaves PostHog's own messages out", () => {
    const target = fakeConsole();
    const records: LogRecord[] = [];
    forwardConsole(target, (record) => records.push(record));
    target.error("[PostHog] Error while flushing PostHog");
    expect(records).toEqual([]);
  });

  it("does not forward what the forwarder itself prints, and survives a forwarder that throws", () => {
    const target: ConsoleLike = fakeConsole();
    const records: LogRecord[] = [];
    forwardConsole(target, (record) => {
      records.push(record);
      target.error("forwarding failed");
      throw new Error("broken");
    });
    expect(() => target.warn("first")).not.toThrow();
    expect(records.map(({ body }) => body)).toEqual(["first"]);
  });

  it("puts the console back as it was", () => {
    const target = fakeConsole();
    const original = target.warn;
    const forward = vi.fn();
    const restore = forwardConsole(target, forward);
    restore();
    expect(target.warn).toBe(original);
    target.warn("after");
    expect(forward).not.toHaveBeenCalled();
  });
});
