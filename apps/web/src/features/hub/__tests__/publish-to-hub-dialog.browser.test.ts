import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  API_URL,
  button,
  inputLabelled,
  link,
  mockApi,
  renderWithApi,
  typeInto,
} from "#/features/api/__tests__/render";
import { PublishToHubDialog } from "#/features/hub/publish-to-hub-dialog";
import { exportPipelineFile } from "@hexlode/format";

import { hubPipeline, webReadyPhotos } from "./fixtures";

const WAIT = { timeout: 5000 };
const SESSION = "/api/auth/get-session";
const named = webReadyPhotos();

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function open(fetch: typeof globalThis.fetch) {
  const { unmount } = renderWithApi(
    createElement(PublishToHubDialog, { isOpen: true, onOpenChange: () => undefined, pipeline: named }),
    { apiUrl: API_URL, fetch },
  );
  cleanup = unmount;
}

describe("publishing to the Hub", () => {
  it("sends a signed-out person to sign in, and publishes nothing", async () => {
    const api = mockApi([{ method: "GET", path: SESSION, respond: () => null }]);
    open(api.fetch);
    await vi.waitFor(() => expect(link("Sign in")?.getAttribute("href")).toBe("/account"), WAIT);
    expect(button("Publish")).toBeNull();
    expect(api.requests.every((request) => request.method === "GET")).toBe(true);
  });

  it("publishes the pipeline with the title and visibility chosen, then shows its link", async () => {
    const published = hubPipeline({ slug: "my-photos", title: "My photos" });
    const api = mockApi([
      { method: "GET", path: SESSION, respond: () => ({ user: { id: "u1", name: "Ada", email: "ada@example.test" } }) },
      { method: "POST", path: "/v1/hub/pipelines", status: 201, respond: () => published },
    ]);
    open(api.fetch);
    await vi.waitFor(() => expect(inputLabelled("Title")?.value).toBe(named.name), WAIT);
    const title = inputLabelled("Title");
    if (!title) throw new Error("No title field");
    typeInto(title, "My photos");
    await vi.waitFor(() => expect(inputLabelled("Title")?.value).toBe("My photos"));
    button("Publish")?.click();

    await vi.waitFor(() => expect(inputLabelled("Link")?.value.endsWith("/hub/my-photos")).toBe(true), WAIT);
    const post = api.requests.find((request) => request.method === "POST");
    const body = (await post?.json()) as { title: string; visibility: string; pipeline: unknown };
    expect(body.title).toBe("My photos");
    expect(body.visibility).toBe("public");
    expect(body.pipeline).toEqual(JSON.parse(exportPipelineFile(named)));
    expect(post?.credentials).toBe("include");
  });

  it("shows the API’s reason when publishing fails", async () => {
    const api = mockApi([
      { method: "GET", path: SESSION, respond: () => ({ user: { id: "u1", name: "Ada", email: "ada@example.test" } }) },
      {
        method: "POST",
        path: "/v1/hub/pipelines",
        status: 422,
        respond: () => ({ error: { code: "VALIDATION_FAILED", message: "The title is taken" } }),
      },
    ]);
    open(api.fetch);
    await vi.waitFor(() => expect(button("Publish")).not.toBeNull(), WAIT);
    button("Publish")?.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain("The title is taken"), WAIT);
  });
});
