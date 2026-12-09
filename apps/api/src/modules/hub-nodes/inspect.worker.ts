/**
 * Checks one uploaded custom node module on its own thread. Reading the manifest runs the module's
 * code, so the API does it here, where a module that never returns is stopped by terminating the
 * thread instead of holding the server.
 */
import { parentPort, workerData } from "node:worker_threads";

import { CustomNodeError, inspectModule } from "@hexlode/core/custom-nodes";

import type { InspectorReply } from "./inspector-protocol";

// oxlint-disable-next-line unicorn/require-post-message-target-origin -- A worker thread's port takes no target origin.
const reply = (message: InspectorReply) => parentPort?.postMessage(message);

try {
  const { sha256, manifest } = await inspectModule(workerData as Uint8Array);
  reply({ ok: true, sha256, manifest });
} catch (reason) {
  // Anything other than a refused module is the server's problem, and ends the thread with an error.
  if (!(reason instanceof CustomNodeError)) throw reason;
  reply({ ok: false, code: reason.code, message: reason.message });
}
