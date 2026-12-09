/** The part of `process` that `flushBeforeExit` uses. */
export interface ProcessLike {
  pid: number;
  once: (signal: NodeJS.Signals, listener: (signal: NodeJS.Signals) => void) => unknown;
  listenerCount: (signal: NodeJS.Signals) => number;
  kill: (pid: number, signal: NodeJS.Signals) => unknown;
}

const SIGNALS: NodeJS.Signals[] = ["SIGTERM", "SIGINT"];

/**
 * Sends the last logs and exceptions when the process is asked to stop. If nothing else handles
 * the signal, it is raised again once they are sent, so the process stops as it would have.
 */
export function flushBeforeExit(reports: { shutdown: () => Promise<void> }, target: ProcessLike = process) {
  for (const signal of SIGNALS) {
    target.once(signal, () => {
      void reports.shutdown().finally(() => {
        if (target.listenerCount(signal) === 0) target.kill(target.pid, signal);
      });
    });
  }
}
