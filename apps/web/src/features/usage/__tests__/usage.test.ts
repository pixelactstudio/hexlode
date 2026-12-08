import { describe, expect, it } from "vite-plus/test";
import { chain } from "@hexlode/core/testing";
import { productRegistry } from "@hexlode/core/nodes";
import { EVENTS } from "#/features/usage/events";
import { pipelineShape } from "#/features/usage/pipeline-shape";
import { scrubSentryEvent, scrubSentryLog, scrubText, stripUrlFragments } from "#/features/usage/scrub";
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
      capture_exceptions: false,
    });
  });

  it("labels every event with the app version and environment", () => {
    const posthog = fakePostHog();
    createAnalytics({
      key: "phc_test",
      appVersion: "1.4.0",
      environment: "staging",
      posthog: posthog.client,
    });
    expect(posthog.registered).toEqual([{ app_version: "1.4.0", environment: "staging" }]);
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

  it("scrubs Sentry messages, exceptions and breadcrumbs", () => {
    const event = scrubSentryEvent({
      message: "Failed on cat.png",
      exception: { values: [{ type: "Error", value: "Decoding a.jpg failed" }] },
      breadcrumbs: [{ message: "dropped b.avif" }],
      user: { email: "ada@example.com" },
    });
    expect(event).toEqual({
      message: "Failed on [file]",
      exception: { values: [{ type: "Error", value: "Decoding [file] failed" }] },
      breadcrumbs: [{ message: "dropped [file]" }],
    });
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

  it("scrubs Sentry log messages and their attributes", () => {
    const log = scrubSentryLog({
      level: "warn",
      message: "Could not read cat.png",
      attributes: { "sentry.message.parameter.0": "dog.webp", count: 2 },
    });
    expect(log).toEqual({
      level: "warn",
      message: "Could not read [file]",
      attributes: { "sentry.message.parameter.0": "[file]", count: 2 },
    });
  });
});
