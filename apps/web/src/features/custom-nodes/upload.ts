/**
 * Publishing a custom node from the account page: the checks a file gets before it is sent, and
 * the API's refusals in words. Plain TypeScript.
 */
import { MAX_CUSTOM_NODE_MODULE_BYTES } from "@hexlode/core/custom-nodes";

import { analyticsErrorCode, toApiError } from "#/features/api/errors";

const MODULE_LIMIT = `${MAX_CUSTOM_NODE_MODULE_BYTES / (1024 * 1024)} MB`;

/** Why a file cannot be published, checked before it is sent, or null when it may be. */
export function moduleFileProblem(file: Pick<File, "name" | "size">): string | null {
  if (!file.name.toLowerCase().endsWith(".wasm")) return "Choose a .wasm file: a WebAssembly module.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_CUSTOM_NODE_MODULE_BYTES) {
    return `This module is larger than ${MODULE_LIMIT}, the most a custom node may be.`;
  }
  return null;
}

/** What each check the API runs on a module means, by the code in `details.code`. */
const MODULE_CHECKS: Record<string, string> = {
  module_too_large: `The module is larger than ${MODULE_LIMIT}.`,
  invalid_module: "This file is not a WebAssembly module, or it does not compile.",
  has_imports: "The module imports something from its host. Custom nodes may not import anything.",
  missing_export: "The module does not export everything custom node ABI version 1 needs.",
  bad_signature: "An export of the module has the wrong signature for custom node ABI version 1.",
  abi_version: "The module was built for another version of the custom node ABI.",
  bad_manifest: "The module’s manifest is missing or not valid.",
  out_of_memory: "The module must declare a memory maximum of at most 512 MB, and start with no more.",
  timeout: "The module took too long to report its manifest.",
  trap: "The module stopped with an error while reporting its manifest.",
};

function checkCode(details: unknown): string | undefined {
  if (typeof details !== "object" || details === null || !("code" in details)) return undefined;
  return typeof details.code === "string" ? details.code : undefined;
}

/** A failed upload in words: the module the API refused and why, or what else went wrong. */
export function uploadErrorMessage(reason: unknown): { title: string; description: string } {
  const error = toApiError(reason);
  if (error.code === "INVALID_MODULE") {
    const code = checkCode(error.details);
    return {
      title: "Invalid module",
      description: (code && MODULE_CHECKS[code]) ?? error.message,
    };
  }
  if (error.code === "NODE_STORAGE_FULL") return { title: "No room left", description: error.message };
  if (error.code === "NODE_QUOTA_EXCEEDED") return { title: "Daily limit reached", description: error.message };
  if (error.code === "NODE_CHECKS_BUSY") return { title: "Try again shortly", description: error.message };
  if (error.code === "PAYLOAD_TOO_LARGE" || error.status === 413) {
    return { title: "Too large", description: `A custom node may be at most ${MODULE_LIMIT}.` };
  }
  if (error.code === "NODE_EXISTS" || error.status === 409) {
    return {
      title: "Already on the Hub",
      description:
        "A custom node with exactly these bytes is published already. Change the module to publish a new version.",
    };
  }
  if (error.isUnauthorized) return { title: "Not signed in", description: "Sign in again to publish." };
  return { title: "Not published", description: error.message };
}

/**
 * A failed upload as an analytics error code: the check an invalid module failed, when it is one
 * the app knows, or the API's own code.
 */
export function uploadErrorCode(reason: unknown): string {
  const error = toApiError(reason);
  if (error.code === "INVALID_MODULE") {
    const code = checkCode(error.details);
    if (code && Object.hasOwn(MODULE_CHECKS, code)) return code;
  }
  return analyticsErrorCode(error);
}
