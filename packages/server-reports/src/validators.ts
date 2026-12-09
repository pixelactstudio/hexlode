import { z } from "zod";

import { DEFAULT_POSTHOG_HOST, ENVIRONMENT_PATTERN } from "./constants";
import type { ServerReportsSettings } from "./types";

const settingsSchema = z.object({
  key: z.string().trim().min(1).max(256),
  host: z
    .url({ protocol: /^https?$/ })
    .catch(DEFAULT_POSTHOG_HOST)
    .default(DEFAULT_POSTHOG_HOST),
  service: z.string().regex(ENVIRONMENT_PATTERN),
  version: z.string().trim().min(1).max(64).optional().catch(undefined),
  environment: z.string().regex(ENVIRONMENT_PATTERN).optional().catch(undefined),
});

export type ParsedServerReportsSettings = z.infer<typeof settingsSchema>;

/** Checks the settings. Without a usable key, or with a malformed service name, reports stay off. */
export function parseServerReportsSettings(settings: ServerReportsSettings): ParsedServerReportsSettings | null {
  const parsed = settingsSchema.safeParse(settings);
  return parsed.success ? parsed.data : null;
}
