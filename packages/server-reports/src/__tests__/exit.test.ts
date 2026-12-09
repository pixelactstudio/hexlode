import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vite-plus/test";

import { flushBeforeExit, type ProcessLike } from "../exit";

function fakeProcess() {
  const emitter = new EventEmitter();
  const kill = vi.fn();
  const target = Object.assign(emitter, { pid: 42, kill }) as unknown as ProcessLike & EventEmitter;
  return { target, kill };
}

describe("flushBeforeExit", () => {
  it("sends what is left when the process is stopped, then lets the signal stop it", async () => {
    const { target, kill } = fakeProcess();
    const shutdown = vi.fn(() => Promise.resolve());
    flushBeforeExit({ shutdown }, target);
    target.emit("SIGTERM", "SIGTERM");
    await vi.waitFor(() => expect(kill).toHaveBeenCalledWith(42, "SIGTERM"));
    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it("leaves stopping to the server when it handles the signal itself", async () => {
    const { target, kill } = fakeProcess();
    const shutdown = vi.fn(() => Promise.resolve());
    target.on("SIGINT", () => undefined);
    flushBeforeExit({ shutdown }, target);
    target.emit("SIGINT", "SIGINT");
    await vi.waitFor(() => expect(shutdown).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(kill).not.toHaveBeenCalled();
  });
});
