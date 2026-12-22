import {
  DEFAULT_DEVICE_MEMORY_GB,
  JXL_WORKER_MEMORY_PER_DECODED_BYTE,
  MEMORY_SHARE_FOR_WORKERS,
  WORKER_MEMORY_PER_DECODED_BYTE,
} from "#/constants";
import type { Pipeline } from "@hexlode/format";

export interface DeviceProfile {
  cores: number;
  deviceMemoryGb: number;
  /** Decoded size of the largest item in the run. */
  largestDecodeBytes: number;
  /** Whether the run may write JPEG XL. */
  writesJxl: boolean;
}

/** Workers for a run: one per core but one, fewer when the largest items would not fit. */
export function choosePoolSize({ cores, deviceMemoryGb, largestDecodeBytes, writesJxl }: DeviceProfile) {
  const byCores = Math.max(1, cores - 1);
  const budget = deviceMemoryGb * 1024 ** 3 * MEMORY_SHARE_FOR_WORKERS;
  const perByte = writesJxl ? JXL_WORKER_MEMORY_PER_DECODED_BYTE : WORKER_MEMORY_PER_DECODED_BYTE;
  const perWorker = Math.max(1, largestDecodeBytes * perByte);
  return Math.max(1, Math.min(byCores, Math.floor(budget / perWorker)));
}

/**
 * Whether a run may write JPEG XL: a node has it as a setting, such as Convert's format, or an
 * input is JPEG XL, which nodes that keep the format write again.
 */
export function writesJxl(pipeline: Pipeline, inputFormats: Iterable<string | undefined>) {
  const chosen = pipeline.nodes.some(({ settings }) => Object.values(settings).flat().includes("jxl"));
  return chosen || [...inputFormats].includes("jxl");
}

export function deviceProfile(largestDecodeBytes: number, runWritesJxl = false): DeviceProfile {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  return {
    cores: nav?.hardwareConcurrency ?? 4,
    deviceMemoryGb:
      (nav as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory ?? DEFAULT_DEVICE_MEMORY_GB,
    largestDecodeBytes,
    writesJxl: runWritesJxl,
  };
}
