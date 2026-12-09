import { notFound, redirect } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ExceptionClient, ExceptionClientOptions, ServerReports } from "@hexlode/server-reports";

import { createWebServerReports, reportingErrors, shouldReport } from "#/features/usage/server-reports";

function fakeClient() {
  const created: { key: string; options: ExceptionClientOptions }[] = [];
  const captured: { distinctId?: string; properties?: Record<string, unknown> }[] = [];
  const client: ExceptionClient = {
    captureException: (_error, distinctId, properties) => captured.push({ distinctId, properties }),
    flush: () => Promise.resolve(),
    shutdown: () => Promise.resolve(),
  };
  return {
    created,
    captured,
    createClient: (key: string, options: ExceptionClientOptions) => {
      created.push({ key, options });
      return client;
    },
  };
}

function fakeReports() {
  return { captureException: vi.fn() } satisfies Pick<ServerReports, "captureException">;
}

describe("web server reports", () => {
  it("are off without the PostHog key the browser uses", () => {
    const posthog = fakeClient();
    const reports = createWebServerReports({ VITE_POSTHOG_HOST: "https://eu.i.posthog.com" }, posthog);
    expect(reports.enabled).toBe(false);
    expect(posthog.created).toHaveLength(0);
  });

  it("read the key and host the browser uses, and label exceptions with the version and environment", () => {
    const posthog = fakeClient();
    const reports = createWebServerReports(
      {
        VITE_POSTHOG_KEY: "phc_live",
        VITE_POSTHOG_HOST: "https://eu.i.posthog.com",
        HEXLODE_VERSION: "1.4.0",
        HEXLODE_ENVIRONMENT: "production",
      },
      { ...posthog, fetch: vi.fn() as unknown as typeof fetch },
    );
    expect(posthog.created[0]).toMatchObject({ key: "phc_live", options: { host: "https://eu.i.posthog.com" } });
    reports.captureException(new Error("x"), { source: "request" });
    expect(posthog.captured).toEqual([
      {
        distinctId: "hexlode-web",
        properties: {
          $process_person_profile: false,
          service: "hexlode-web",
          app_version: "1.4.0",
          environment: "production",
          source: "request",
        },
      },
    ]);
  });

  it("remove file names and paths from exception messages", () => {
    const posthog = fakeClient();
    createWebServerReports({ VITE_POSTHOG_KEY: "phc_live" }, { ...posthog, fetch: vi.fn() as unknown as typeof fetch });
    const sent = posthog.created[0].options.before_send({
      event: "$exception",
      properties: { $exception_list: [{ type: "Error", value: "Could not read /srv/uploads/cat.png" }] },
    });
    expect(sent?.properties?.$exception_list).toEqual([{ type: "Error", value: "Could not read [path]" }]);
  });
});

describe("which server errors are reported", () => {
  it("skips redirects, not-found answers and browsers that disconnect", () => {
    expect(shouldReport(redirect({ to: "/" }))).toBe(false);
    expect(shouldReport(notFound())).toBe(false);
    expect(shouldReport(new DOMException("This operation was aborted", "AbortError"))).toBe(false);
    expect(shouldReport(new TypeError("x is undefined"))).toBe(true);
  });
});

describe("reportingErrors", () => {
  it("reports an error with its properties, then rethrows it", async () => {
    const reports = fakeReports();
    const error = new TypeError("x is undefined");
    await expect(
      reportingErrors(
        reports,
        () => Promise.reject(error),
        () => ({ source: "request", path: "/studio" }),
      ),
    ).rejects.toBe(error);
    expect(reports.captureException).toHaveBeenCalledWith(error, { source: "request", path: "/studio" });
  });

  it("rethrows redirects without reporting them, and passes results through", async () => {
    const reports = fakeReports();
    const redirection = redirect({ to: "/" });
    await expect(
      reportingErrors(
        reports,
        () => Promise.reject(redirection),
        () => ({}),
      ),
    ).rejects.toBe(redirection);
    await expect(
      reportingErrors(
        reports,
        () => "ok",
        () => ({}),
      ),
    ).resolves.toBe("ok");
    expect(reports.captureException).not.toHaveBeenCalled();
  });
});
