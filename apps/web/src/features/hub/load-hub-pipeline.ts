import { type HubPipeline, HubPipelineSlugSchema } from "@hexlode/api-contract/client";

import { isApiConfigured } from "#/features/api/api-context";
import { createApiClient } from "#/features/api/client";
import { API_SERVER_RENDER_TIMEOUT_MS } from "#/features/api/constants";

interface LoadedHubPipeline {
  configured: boolean;
  pipeline: HubPipeline | null;
  /** When the pipeline was read in the browser, with its cookie; 0 when the server read it. */
  readAt: number;
}

/**
 * Reads a Hub pipeline for its page, on the server for the first paint and its head tags, in the
 * browser on later visits. A slow or failing API leaves the page to read it again in the browser.
 */
export async function loadHubPipeline(
  apiUrl: string | undefined,
  slug: string,
  signal: AbortSignal,
  fetch?: typeof globalThis.fetch,
): Promise<LoadedHubPipeline> {
  if (!isApiConfigured(apiUrl)) return { configured: false, pipeline: null, readAt: 0 };
  if (!HubPipelineSlugSchema.safeParse(slug).success) return { configured: true, pipeline: null, readAt: 0 };
  const onServer = typeof window === "undefined";
  try {
    const pipeline = await createApiClient({
      baseUrl: apiUrl,
      ...(fetch ? { fetch } : {}),
      ...(onServer ? { timeoutMs: API_SERVER_RENDER_TIMEOUT_MS } : {}),
    }).hub.get(slug, { signal });
    return { configured: true, pipeline, readAt: onServer ? 0 : Date.now() };
  } catch {
    return { configured: true, pipeline: null, readAt: 0 };
  }
}
