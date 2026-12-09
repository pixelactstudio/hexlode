import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { HubNode } from "@hexlode/api-contract/client";

import { CustomNodesCard } from "#/features/account/custom-nodes-card";
import type * as UsageModule from "#/features/usage/usage";
import { API_URL, button, mockApi, renderWithApi } from "#/features/api/__tests__/render";

const tracked = vi.hoisted(() => [] as { event: string; properties: Record<string, unknown> }[]);

vi.mock("#/features/usage/usage", async (importOriginal) => ({
  ...(await importOriginal<typeof UsageModule>()),
  track: (event: string, properties: Record<string, unknown>) => {
    tracked.push({ event, properties });
  },
}));

const WAIT = { timeout: 5000 };
const USER_ID = "u1";

function node(sha: string, name: string, archivedAt: string | null = null): HubNode {
  return {
    sha256: sha.repeat(64),
    name,
    version: "1.0.0",
    description: "",
    manifest: {
      name,
      version: "1.0.0",
      description: "",
      settings: {
        type: "object",
        properties: {
          amount: { type: "number", title: "Amount", default: 1, minimum: 0, maximum: 2 },
          soft: { type: "boolean", title: "Soft", default: true },
        },
      },
    },
    manifestVerified: true,
    sizeBytes: 2048,
    owner: { id: USER_ID, name: "Ada" },
    createdAt: "2026-12-01T10:00:00.000Z",
    archivedAt,
  };
}

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
  tracked.length = 0;
});

function render(fetch: typeof globalThis.fetch) {
  const { container, unmount } = renderWithApi(createElement(CustomNodesCard, { userId: USER_ID }), {
    apiUrl: API_URL,
    fetch,
  });
  cleanup = unmount;
  return container;
}

function chooseFile(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][aria-label="WebAssembly module"]');
  if (!input) throw new Error("No module input");
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("the custom nodes card", () => {
  it("lists the person’s own nodes with one scope=mine request, archived ones marked", async () => {
    const api = mockApi([
      {
        method: "GET",
        path: "/v1/hub/nodes",
        respond: () => ({
          items: [node("a", "Soft glow"), node("b", "Old grain", "2026-12-02T10:00:00.000Z")],
          nextCursor: null,
        }),
      },
    ]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(container.textContent).toContain("Old grain"), WAIT);
    expect(container.textContent).toContain("Soft glow");
    expect(container.textContent).toContain("Archived");
    expect(api.requests).toHaveLength(1);
    expect(new URL(api.requests[0]?.url ?? "").searchParams.get("scope")).toBe("mine");
    // Only the node still listed can be archived.
    expect(
      [...container.querySelectorAll("button")].filter((element) => element.textContent?.trim() === "Archive"),
    ).toHaveLength(1);
  });

  it("archives a node only after the person confirms, and counts it", async () => {
    let archived = false;
    const api = mockApi([
      {
        method: "GET",
        path: "/v1/hub/nodes",
        respond: () => ({
          items: [archived ? node("a", "Soft glow", "2026-12-09T10:00:00.000Z") : node("a", "Soft glow")],
          nextCursor: null,
        }),
      },
      {
        method: "POST",
        path: `/v1/hub/nodes/${"a".repeat(64)}/archive`,
        respond: () => {
          archived = true;
          return node("a", "Soft glow", "2026-12-09T10:00:00.000Z");
        },
      },
    ]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(button("Archive")).not.toBeNull(), WAIT);
    button("Archive")?.click();
    await vi.waitFor(() => expect(button("Archive node")).not.toBeNull(), WAIT);
    expect(api.requests.some((request) => request.method === "POST")).toBe(false);

    button("Archive node")?.click();
    await vi.waitFor(() => expect(api.requests.some((request) => request.method === "POST")).toBe(true), WAIT);
    await vi.waitFor(() => expect(container.textContent).toContain("Archived"), WAIT);
    expect(button("Archive")).toBeNull();
    expect(tracked).toContainEqual({ event: "custom_node_action", properties: { action: "archive", result: "ok" } });
  });

  it("counts an upload by its size and settings, without its name or hash", async () => {
    const api = mockApi([
      { method: "GET", path: "/v1/hub/nodes", respond: () => ({ items: [], nextCursor: null }) },
      { method: "POST", path: "/v1/hub/nodes", status: 201, respond: () => node("c", "Soft glow") },
    ]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(container.textContent).toContain("No custom nodes"), WAIT);
    chooseFile(new File([new Uint8Array(2048)], "soft-glow.wasm", { type: "application/wasm" }));

    await vi.waitFor(() => expect(container.textContent).toContain("Published Soft glow 1.0.0"), WAIT);
    const upload = tracked.find((entry) => entry.event === "custom_node_action");
    expect(upload?.properties).toMatchObject({ action: "upload", result: "ok", sizeBytes: 2048, settingCount: 2 });
    expect(upload?.properties.durationMs).toEqual(expect.any(Number));
    expect(JSON.stringify(upload)).not.toContain("Soft glow");
    expect(JSON.stringify(upload)).not.toContain("c".repeat(64));
  });

  it("counts a refused upload by the check it failed", async () => {
    const api = mockApi([
      { method: "GET", path: "/v1/hub/nodes", respond: () => ({ items: [], nextCursor: null }) },
      {
        method: "POST",
        path: "/v1/hub/nodes",
        status: 400,
        respond: () => ({ error: { code: "INVALID_MODULE", message: "Refused", details: { code: "has_imports" } } }),
      },
    ]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(container.textContent).toContain("No custom nodes"), WAIT);
    chooseFile(new File([new Uint8Array(16)], "bad.wasm", { type: "application/wasm" }));
    await vi.waitFor(() => expect(container.textContent).toContain("Invalid module"), WAIT);
    expect(tracked).toContainEqual({
      event: "custom_node_action",
      properties: { action: "upload", result: "error", sizeBytes: 16, errorCode: "has_imports" },
    });
  });
});
