import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ApiKey } from "@hexlode/api-contract/client";

import { AccountPage } from "#/features/account/account-page";
import { API_URL, button, inputLabelled, mockApi, renderWithApi, typeInto } from "#/features/api/__tests__/render";

const WAIT = { timeout: 5000 };
const SESSION = "/api/auth/get-session";
const USER = { user: { id: "u1", name: "Ada Lovelace", email: "ada@example.test", image: null } };

const key = (id: string, name: string): ApiKey => ({
  id,
  name,
  start: "hxl_ab12",
  createdAt: "2026-11-02T10:00:00.000Z",
  expiresAt: null,
  lastUsedAt: null,
});

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function render(fetch: typeof globalThis.fetch, signInError?: string) {
  const { container, unmount } = renderWithApi(createElement(AccountPage, { signInError }), { apiUrl: API_URL, fetch });
  cleanup = unmount;
  return container;
}

describe("the account page", () => {
  it("offers GitHub, Google and a passkey to a signed-out person", async () => {
    const api = mockApi([{ method: "GET", path: SESSION, respond: () => null }]);
    render(api.fetch);
    await vi.waitFor(() => expect(button("Continue with GitHub")).not.toBeNull(), WAIT);
    expect(button("Continue with Google")).not.toBeNull();
    expect(button("Sign in with a passkey")).not.toBeNull();
    expect(button("Sign out")).toBeNull();
    expect(api.requests.map((request) => new URL(request.url).pathname)).toEqual([SESSION]);
  });

  it("shows the sign-in error the API sent back", async () => {
    const api = mockApi([{ method: "GET", path: SESSION, respond: () => null }]);
    const container = render(api.fetch, "access_denied");
    await vi.waitFor(() => expect(container.textContent).toContain("Not signed in"), WAIT);
  });

  it("lists the signed-in person’s keys, and shows a new key once", async () => {
    const keys = [key("k1", "Laptop")];
    const api = mockApi([
      { method: "GET", path: SESSION, respond: () => USER },
      { method: "GET", path: "/v1/keys", respond: () => ({ items: keys }) },
      {
        method: "POST",
        path: "/v1/keys",
        status: 201,
        respond: () => ({ key: key("k2", "Build server"), plaintext: "hxl_ab12secretpart" }),
      },
    ]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(container.textContent).toContain("Laptop"), WAIT);
    expect(container.textContent).toContain("Ada Lovelace");
    expect(button("Sign out")).not.toBeNull();

    const name = inputLabelled("Key name");
    if (!name) throw new Error("No key name field");
    typeInto(name, "Build server");
    await vi.waitFor(() => expect(button("Create key")?.disabled).toBe(false));
    button("Create key")?.click();

    await vi.waitFor(() => expect(inputLabelled("API key")?.value).toBe("hxl_ab12secretpart"), WAIT);
    expect(container.textContent).toContain("Build server");
    const post = api.requests.find((request) => request.method === "POST");
    expect(await post?.json()).toMatchObject({ name: "Build server" });
  });

  it("revokes a key only after the person confirms", async () => {
    const api = mockApi([
      { method: "GET", path: SESSION, respond: () => USER },
      { method: "GET", path: "/v1/keys", respond: () => ({ items: [key("k1", "Laptop")] }) },
      { method: "DELETE", path: "/v1/keys/k1", respond: () => ({ id: "k1", revoked: true }) },
    ]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(button("Revoke")).not.toBeNull(), WAIT);
    button("Revoke")?.click();
    await vi.waitFor(() => expect(button("Revoke key")).not.toBeNull(), WAIT);
    expect(api.requests.some((request) => request.method === "DELETE")).toBe(false);

    button("Revoke key")?.click();
    await vi.waitFor(() => expect(api.requests.some((request) => request.method === "DELETE")).toBe(true), WAIT);
    await vi.waitFor(() => expect(container.textContent).not.toContain("Laptop"), WAIT);
  });
});
