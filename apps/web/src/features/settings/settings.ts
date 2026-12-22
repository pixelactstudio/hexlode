/**
 * User settings. Written to browser storage only when the user changes one.
 */
import { z } from "zod";

import {
  DEFAULT_STEP_CACHE_GIGABYTES,
  MAX_STEP_CACHE_GIGABYTES,
  MIN_STEP_CACHE_GIGABYTES,
  SETTINGS_KEY,
} from "#/features/settings/constants";
import { VIEWER_DEFAULT_HEIGHT, VIEWER_MAX_HEIGHT, VIEWER_MIN_HEIGHT } from "#/features/studio/constants";

const settingsSchema = z.object({
  stepCacheGigabytes: z
    .number()
    .min(MIN_STEP_CACHE_GIGABYTES)
    .max(MAX_STEP_CACHE_GIGABYTES)
    .catch(DEFAULT_STEP_CACHE_GIGABYTES)
    .default(DEFAULT_STEP_CACHE_GIGABYTES),
  /** Whether the Studio's Viewer is open, and its height in pixels. */
  viewerOpen: z.boolean().catch(false).default(false),
  viewerHeight: z
    .number()
    .min(VIEWER_MIN_HEIGHT)
    .max(VIEWER_MAX_HEIGHT)
    .catch(VIEWER_DEFAULT_HEIGHT)
    .default(VIEWER_DEFAULT_HEIGHT),
});

export type Settings = z.infer<typeof settingsSchema>;

function storage() {
  return typeof window === "undefined" ? undefined : window.localStorage;
}

export function readSettings(): Settings {
  try {
    const raw = storage()?.getItem(SETTINGS_KEY);
    return settingsSchema.parse(raw ? JSON.parse(raw) : {});
  } catch {
    return settingsSchema.parse({});
  }
}

export function writeSettings(changes: Partial<Settings>) {
  const next = settingsSchema.parse({ ...readSettings(), ...changes });
  storage()?.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}
