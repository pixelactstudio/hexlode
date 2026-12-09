import { describe, expect, it } from "vite-plus/test";
import { chain } from "@hexlode/core/testing";
import { productRegistry } from "@hexlode/core/nodes";
import { EVENTS } from "#/features/usage/events";
import { pipelineShape } from "#/features/usage/pipeline-shape";
import { scrubBrowserLog, scrubExceptionEvent, scrubText, stripUrlFragments } from "#/features/usage/scrub";
import { createAnalytics, POSTHOG_OPTIONS } from "#/features/usage/usage";

function fakePostHog() {
  const captured: { event: string; properties: Record<string, unknown> }[] = [];
  const inits: { key: string; options: Record<string, unknown> }[] = [];
  const registered: Record<string, unknown>[] = [];
  return {
    captured,
    inits,
    registered,
    client: {
      init: (key: string, options: Record<string, unknown>) => inits.push({ key, options }),
      capture: (event: string, properties: Record<string, unknown>) => captured.push({ event, properties }),
      register: (properties: Record<string, unknown>) => registered.push(properties),
    },
  };
}

describe("analytics", () => {
  it("starts PostHog as the TanStack Start guide shows, cookieless and without person profiles", () => {
    const posthog = fakePostHog();
    createAnalytics({ key: "phc_test", host: "https://eu.i.posthog.com", posthog: posthog.client });
    expect(posthog.inits).toHaveLength(1);
    const { options } = posthog.inits[0];
    expect(options).toMatchObject({
      api_host: "https://eu.i.posthog.com",
      defaults: "2026-05-30",
      cookieless_mode: "always",
      person_profiles: "never",
      disable_session_recording: true,
    });
    // Pageviews, page leaves, clicks, heatmaps and web vitals are captured automatically.
    expect(options.capture_pageview).not.toBe(false);
    expect(options.autocapture).not.toBe(false);
    expect(options).toMatchObject({
      capture_heatmaps: true,
      capture_performance: { web_vitals: true },
    });
  });

  // File names are shown on screen, so autocapture records which element was used, never its text.
  it("keeps element text and attributes out of autocaptured events", () => {
    const posthog = fakePostHog();
    createAnalytics({ key: "phc_test", posthog: posthog.client });
    expect(posthog.inits[0].options).toMatchObject({
      mask_all_text: true,
      mask_all_element_attributes: true,
    });
  });

  it("captures uncaught errors and rejections for error tracking, and console output for PostHog Logs", () => {
    const posthog = fakePostHog();
    createAnalytics({ key: "phc_test", posthog: posthog.client });
    const { options } = posthog.inits[0];
    expect(options.capture_exceptions).toEqual({
      capture_unhandled_errors: true,
      capture_unhandled_rejections: true,
      capture_console_errors: false,
    });
    expect(options.logs).toMatchObject({ captureConsoleLogs: true, beforeSend: scrubBrowserLog });
  });

  it("removes file names and paths from exception messages before they are sent", () => {
    const posthog = fakePostHog();
    createAnalytics({ key: "phc_test", posthog: posthog.client });
    const beforeSend = posthog.inits[0].options.before_send as (event: unknown) => unknown;
    const frames = [{ filename: "https://hexlode.app/assets/index-a1.js", lineno: 3 }];
    const sent = beforeSend({
      event: "$exception",
      properties: {
        $exception_list: [
          { type: "Error", value: "Could not decode holiday.heic", stacktrace: { frames } },
          { type: "TypeError", value: "Failed at https://hexlode.app/tools/shared#1.eJxSecret" },
        ],
        $exception_message: "Could not decode holiday.heic",
        $current_url: "https://hexlode.app/studio#1.eJxSecret",
      },
    });
    expect(sent).toEqual({
      event: "$exception",
      properties: {
        $exception_list: [
          { type: "Error", value: "Could not decode [file]", stacktrace: { frames } },
          { type: "TypeError", value: "Failed at https:/[path]" },
        ],
        $exception_message: "Could not decode [file]",
        $current_url: "https://hexlode.app/studio",
      },
    });
  });

  it("labels every event with the app version and environment", () => {
    const posthog = fakePostHog();
    createAnalytics({
      key: "phc_test",
      appVersion: "1.4.0",
      environment: "production",
      posthog: posthog.client,
    });
    expect(posthog.registered).toEqual([{ app_version: "1.4.0", environment: "production" }]);
  });

  // PostHog hashes the IP into the daily cookieless ID and drops cookieless events without one.
  it("leaves the IP for PostHog to hash into the cookieless ID", () => {
    const options: Record<string, unknown> = POSTHOG_OPTIONS;
    const beforeSend = options.before_send as ((event: unknown) => unknown) | undefined;
    const event = { event: "x", properties: { itemCount: 2 } };
    expect(beforeSend ? beforeSend(event) : event).toEqual(event);
  });

  // A pipeline link carries the whole pipeline after the `#`, private settings included.
  it("keeps pipeline links out of every URL PostHog sends", () => {
    const posthog = fakePostHog();
    createAnalytics({ key: "phc_test", posthog: posthog.client });
    const { options } = posthog.inits[0];
    expect(options.disable_capture_url_hashes).toBe(true);
    const beforeSend = options.before_send as (event: unknown) => unknown;
    const link = "https://hexlode.app/tools/shared#1.eJxSecretWatermark";
    const timestamp = new Date(1_000);
    const sent = beforeSend({
      uuid: "u",
      event: "$pageview",
      timestamp,
      properties: {
        $current_url: link,
        $pathname: "/tools/shared",
        $referrer: `${link}-before`,
        $prev_pageview_url: link,
        $heatmap_data: { [link]: [{ x: 1, y: 2 }] },
        $web_vitals_LCP_event: { value: 120, $current_url: link },
        $elements: [{ tag_name: "a", attr__href: "/tools/shared#1.eJxSecretWatermark" }],
      },
      $set_once: { $initial_current_url: link },
    }) as { timestamp: Date };
    const serialised = JSON.stringify(sent);
    expect(serialised).not.toContain("Secret");
    expect(sent).toMatchObject({
      properties: {
        $current_url: "https://hexlode.app/tools/shared",
        $pathname: "/tools/shared",
        $heatmap_data: { "https://hexlode.app/tools/shared": [{ x: 1, y: 2 }] },
        $web_vitals_LCP_event: { value: 120, $current_url: "https://hexlode.app/tools/shared" },
      },
      $set_once: { $initial_current_url: "https://hexlode.app/tools/shared" },
    });
    expect(sent.timestamp).toBe(timestamp);
    expect(beforeSend(null)).toBeNull();
  });

  it("does nothing without a key", () => {
    const posthog = fakePostHog();
    const analytics = createAnalytics({ posthog: posthog.client });
    analytics.track("page_viewed", { page: "quick-tool", tool: "convert" });
    expect(posthog.inits).toHaveLength(0);
    expect(posthog.captured).toHaveLength(0);
  });

  it("sends events with allowed properties", () => {
    const posthog = fakePostHog();
    const analytics = createAnalytics({ key: "k", posthog: posthog.client });
    analytics.track("run_finished", {
      surface: "studio",
      status: "complete",
      itemCount: 3,
      processed: 2,
      skipped: 1,
      failed: 0,
      cached: 0,
      durationMs: 1200,
      inputBytes: 10,
      outputBytes: 5,
      failureCodes: [],
      warningCodes: ["metadata_dropped"],
    });
    expect(posthog.captured.map(({ event }) => event)).toEqual(["run_finished"]);
  });

  it("sends node removals, engine problems and colour mode changes", () => {
    const posthog = fakePostHog();
    const analytics = createAnalytics({ key: "k", posthog: posthog.client });
    analytics.track("node_removed", { nodeType: "resize", method: "keyboard" });
    analytics.track("engine_unavailable", { reason: "insecure" });
    analytics.track("colour_mode_changed", { mode: "light" });
    expect(posthog.captured).toEqual([
      { event: "node_removed", properties: { nodeType: "resize", method: "keyboard" } },
      { event: "engine_unavailable", properties: { reason: "insecure" } },
      { event: "colour_mode_changed", properties: { mode: "light" } },
    ]);
  });

  it("refuses events carrying anything outside their schema, such as a file name", () => {
    const posthog = fakePostHog();
    const analytics = createAnalytics({ key: "k", posthog: posthog.client });
    analytics.track("page_viewed", { page: "quick-tool", fileName: "holiday.jpg" } as never);
    analytics.track("page_viewed", { page: "quick-tool", tool: "my secret tool" } as never);
    expect(posthog.captured).toEqual([]);
  });

  it("sends custom node uploads and archives with sizes, setting counts and codes, never names or hashes", () => {
    const posthog = fakePostHog();
    const analytics = createAnalytics({ key: "k", posthog: posthog.client });
    analytics.track("custom_node_action", {
      action: "upload",
      result: "ok",
      sizeBytes: 2048,
      settingCount: 2,
      durationMs: 340,
    });
    analytics.track("custom_node_action", {
      action: "upload",
      result: "error",
      sizeBytes: 10,
      errorCode: "has_imports",
    });
    analytics.track("custom_node_action", { action: "archive", result: "ok" });
    analytics.track("custom_node_action", { action: "upload", result: "ok", name: "Soft glow" } as never);
    analytics.track("custom_node_action", { action: "archive", result: "ok", sha256: "a".repeat(64) } as never);
    expect(posthog.captured).toEqual([
      {
        event: "custom_node_action",
        properties: { action: "upload", result: "ok", sizeBytes: 2048, settingCount: 2, durationMs: 340 },
      },
      {
        event: "custom_node_action",
        properties: { action: "upload", result: "error", sizeBytes: 10, errorCode: "has_imports" },
      },
      { event: "custom_node_action", properties: { action: "archive", result: "ok" } },
    ]);
  });

  // `page_viewed` names the quick tool, so a second event for the same visit would count it twice.
  it("counts a quick tool being opened once, as a page view", () => {
    expect(Object.keys(EVENTS)).toContain("page_viewed");
    expect(Object.keys(EVENTS)).not.toContain("quick_tool_opened");
  });
});

describe("pipelineShape", () => {
  it("describes node types and settings but leaves out text the user typed", () => {
    const shape = pipelineShape(
      chain(["rename", { template: "Holiday in Rome {name}" }], ["convert", { format: "avif" }]),
      productRegistry,
    );
    expect(shape.nodeTypes).toEqual(["files", "rename", "convert", "output"]);
    expect(shape.connectionCount).toBe(3);
    const serialised = JSON.stringify(shape);
    expect(serialised).not.toContain("Rome");
    expect(serialised).not.toContain('hexlode"');
    expect(shape.nodes.find((node) => node.type === "convert")?.settings).toMatchObject({
      format: "avif",
      avif: { quality: 60 },
    });
  });
});

describe("pipelineShape of later nodes", () => {
  it("leaves out watermark text, logos, author names and file names", () => {
    const shape = pipelineShape(
      chain(
        ["text-watermark", { text: "Property of Ada Lovelace", opacity: 40 }],
        ["image-watermark", { logo: { name: "ada-logo.png", data: "iVBORw0KGgo=", width: 64, height: 32 } }],
        ["set-copyright", { artist: "Ada Lovelace", copyright: "© 2026 Ada Lovelace" }],
        ["images-to-pdf", { name: "ada-portfolio" }],
      ),
      productRegistry,
    );
    const serialised = JSON.stringify(shape);
    for (const text of ["Ada", "Lovelace", "logo", "iVBOR", "portfolio"]) {
      expect(serialised).not.toContain(text);
    }
    expect(shape.nodes.find((node) => node.type === "text-watermark")?.settings).toMatchObject({
      opacity: 40,
      tile: false,
    });
  });
});

describe("scrub", () => {
  it("removes file names and paths from text", () => {
    expect(scrubText('Could not decode "IMG 2041 (copy).HEIC" in /Users/ada/Trip/beach.jpg')).toBe(
      'Could not decode "[file]" in [path]',
    );
    expect(scrubText("photo-2.webp could not be made smaller than 12 KB.")).toBe(
      "[file] could not be made smaller than 12 KB.",
    );
  });

  it("removes the part after the # from URLs and paths, and leaves other text alone", () => {
    expect(
      stripUrlFragments({
        url: "https://hexlode.app/tools/shared#1.abc",
        to: "/tools/shared#1.abc",
        text: "Opened https://hexlode.app/tools/shared#1.abc in a tab",
        plain: "Node #3 and colour #fff",
        list: ["/studio#x", 4, null, true],
      }),
    ).toEqual({
      url: "https://hexlode.app/tools/shared",
      to: "/tools/shared",
      text: "Opened https://hexlode.app/tools/shared in a tab",
      plain: "Node #3 and colour #fff",
      list: ["/studio", 4, null, true],
    });
  });

  it("sends console warnings and errors to PostHog Logs without file names, and drops the rest", () => {
    expect(
      scrubBrowserLog({
        body: "Could not read cat.png from https://hexlode.app/studio#1.eJxSecret",
        level: "warn",
        attributes: { "log.source": "console.warn", "arg.1": "/Users/ada/dog.webp", count: 2 },
      }),
    ).toEqual({
      body: "Could not read [file] from https:/[path]",
      level: "warn",
      attributes: { "log.source": "console.warn", "arg.1": "[path]", count: 2 },
    });
    expect(scrubBrowserLog({ body: "Worker crashed", level: "error" })).toEqual({
      body: "Worker crashed",
      level: "error",
    });
    expect(scrubBrowserLog({ body: "Rendering", level: "info" })).toBeNull();
    expect(scrubBrowserLog({ body: "Rendering", level: "debug" })).toBeNull();
    expect(scrubBrowserLog({ body: "Rendering" })).toBeNull();
  });

  it("leaves PostHog's own console messages out of the logs", () => {
    expect(
      scrubBrowserLog({ body: "[PostHog Toolbar][api] Request failed: load_experiments", level: "warn" }),
    ).toBeNull();
    expect(scrubBrowserLog({ body: "[PostHog.js] persistence is set to 'memory'", level: "error" })).toBeNull();
  });

  it("leaves events other than exceptions to the URL scrub alone", () => {
    const event = { event: "$pageview", properties: { message: "holiday.heic" } };
    expect(scrubExceptionEvent(event)).toBe(event);
  });
});
