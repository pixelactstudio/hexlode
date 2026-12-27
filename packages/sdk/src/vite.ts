/**
 * The Vite plugin: sets Vite up for the SDK's engine worker, and checks the project's pipeline
 * files. In development a broken one covers the page with what is wrong until it is put right, and a
 * build stops. Runs in Node.js.
 */
import { relative, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import { type CheckedFile, checkFile, checkPaths, isJson } from "#/check-files";
import { problemLines } from "#/problems";

/** The parts of Vite the plugin uses, so the package needs neither Vite nor its types. */
interface Logger {
  warn: (message: string) => void;
  error: (message: string) => void;
}

interface DevServer {
  ws: { send: (payload: never) => void; on: (event: "connection", listener: () => void) => unknown };
}

export interface HexlodePlugin {
  name: string;
  config: () => { worker: { format: "es" }; optimizeDeps: { exclude: string[] } };
  configResolved: (config: { root: string; command: "build" | "serve"; logger: Logger }) => void;
  buildStart: () => Promise<void>;
  configureServer: (server: DevServer) => void;
  hotUpdate: (
    this: { environment: { name: string } },
    change: { file: string; server: DevServer },
  ) => Promise<never[] | undefined>;
}

/**
 * How long a changed file is left to settle. The file watcher tells of one change in 50 ms and drops
 * the rest, such as the second write of an editor that formats what it saved.
 */
const SETTLE_MS = 100;

/** Vite writes paths with `/` on every system. */
const normal = (path: string) => path.replaceAll(sep, "/");

export function hexlode(): HexlodePlugin {
  let root = "";
  let isBuild = false;
  let logger: Logger | undefined;
  /** In development, the files with errors by path. */
  const broken = new Map<string, CheckedFile>();

  const report = ({ file, problems }: CheckedFile) =>
    [normal(relative(root, file)), ...problemLines(problems)].join("\n");

  const take = (result: CheckedFile) => {
    const file = normal(result.file);
    if (!result.ok) {
      broken.set(file, result);
      logger?.error(`Hexlode found a broken pipeline.\n${report(result)}`);
      return;
    }
    broken.delete(file);
    if (result.problems.length > 0) logger?.warn(report(result));
  };

  const show = ({ ws }: DevServer) => {
    const [id] = broken.keys();
    if (id === undefined) return;
    const message = [...broken.values()].map(report).join("\n\n");
    ws.send({ type: "error", err: { message, stack: "", id, plugin: "hexlode" } } as never);
  };

  return {
    name: "hexlode",
    // The worker loads each codec when it needs it, which Vite's default worker format cannot build,
    // and pre-bundling breaks how the package finds its worker.
    config: () => ({ worker: { format: "es" }, optimizeDeps: { exclude: ["@hexlode/sdk"] } }),
    configResolved(config) {
      root = config.root;
      isBuild = config.command === "build";
      logger = config.logger;
    },
    async buildStart() {
      if (!isBuild) return;
      const checked = await checkPaths([root]);
      const failed = checked.filter(({ ok }) => !ok);
      if (failed.length > 0) throw new Error(`Hexlode found broken pipelines.\n${failed.map(report).join("\n")}`);
      for (const result of checked) if (result.problems.length > 0) logger?.warn(report(result));
    },
    configureServer(server) {
      // A page that loads clears what the last one showed, so each is told again.
      server.ws.on("connection", () => show(server));
      void checkPaths([root]).then((checked) => {
        for (const result of checked) take(result);
        show(server);
      });
    },
    async hotUpdate({ file, server }) {
      if (this.environment.name !== "client" || !isJson(file)) return undefined;
      await wait(SETTLE_MS);
      const wasBroken = broken.delete(normal(file));
      const result = await checkFile(file);
      // Some other file, which Vite updates as always.
      if (!result && !wasBroken) return undefined;
      if (result) take(result);
      // Loading the page again gives it the new pipeline, and takes the message of a mended one away.
      if (broken.size > 0) show(server);
      else server.ws.send({ type: "full-reload" } as never);
      return [];
    },
  };
}
