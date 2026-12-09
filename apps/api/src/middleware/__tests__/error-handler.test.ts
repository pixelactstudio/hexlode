import { describe, expect, it, vi } from "vite-plus/test";

import { AppError, NotFoundError } from "../../lib/errors";
import { createRouter } from "../../lib/hono";
import { silentLogger } from "../../lib/logger";
import { createErrorHandler } from "../error-handler";
import { requestId } from "../request-id";

function appThatThrows(error: unknown) {
  const reports = { captureException: vi.fn() };
  const app = createRouter();
  app.use("*", requestId);
  app.get("/v1/things/:id", () => {
    throw error;
  });
  app.onError(createErrorHandler(silentLogger, { reports, revision: "abc1234" }));
  return { app, reports };
}

describe("error handler reports", () => {
  it("sends an unexpected error to PostHog with the request id, route, status and revision only", async () => {
    const error = new TypeError("Cannot read properties of undefined (reading 'secret@example.com')");
    const { app, reports } = appThatThrows(error);
    const response = await app.request("/v1/things/42?token=abc", {
      method: "GET",
      headers: { cookie: "session=secret", "x-forwarded-for": "203.0.113.7" },
    });
    expect(response.status).toBe(500);
    expect(reports.captureException).toHaveBeenCalledTimes(1);
    expect(reports.captureException).toHaveBeenCalledWith(error, {
      requestId: response.headers.get("x-request-id"),
      method: "GET",
      route: "/v1/things/:id",
      status: 500,
      revision: "abc1234",
    });
  });

  it("sends a 5xx error the API raised itself", async () => {
    const { app, reports } = appThatThrows(new AppError(503, "ENGINE_UNAVAILABLE", "Engine unavailable"));
    const response = await app.request("/v1/things/1");
    expect(response.status).toBe(503);
    expect(reports.captureException).toHaveBeenCalledWith(
      expect.any(AppError),
      expect.objectContaining({ status: 503 }),
    );
  });

  it("keeps the caller's own mistakes, the 4xx answers, out of error tracking", async () => {
    const { app, reports } = appThatThrows(new NotFoundError("Thing"));
    const response = await app.request("/v1/things/1");
    expect(response.status).toBe(404);
    expect(reports.captureException).not.toHaveBeenCalled();
  });
});
