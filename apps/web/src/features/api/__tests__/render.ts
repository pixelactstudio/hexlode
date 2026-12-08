import { Theme } from "@astryxdesign/core/theme";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vite-plus/test";

import { ApiProvider } from "#/features/api/api-provider";
import { hexlodeTheme } from "#/features/theme/hexlode";

export const API_URL = "https://api.example.test";

/** One answer the mocked API gives: the method and path it matches, and the response. */
export interface Route {
  method: string;
  path: string | RegExp;
  respond: (request: Request) => unknown;
  status?: number;
}

/**
 * A fetch that answers like the API from `routes`, records every request, and fails the test
 * loudly (404 with the envelope) for any request no route expects.
 */
export function mockApi(routes: Route[]) {
  const requests: Request[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    const { pathname } = new URL(request.url);
    const route = routes.find(
      (candidate) =>
        candidate.method === request.method &&
        (typeof candidate.path === "string" ? candidate.path === pathname : candidate.path.test(pathname)),
    );
    if (!route) {
      return Promise.resolve(
        Response.json(
          { error: { code: "NOT_FOUND", message: `No mock for ${request.method} ${pathname}` } },
          { status: 404 },
        ),
      );
    }
    return Promise.resolve().then(() => Response.json(route.respond(request), { status: route.status ?? 200 }));
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
}

/** Renders `node` with the theme, a fresh query cache and the API at `apiUrl`, if any. */
export function renderWithApi(node: ReactNode, options: { apiUrl?: string; fetch?: typeof globalThis.fetch } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const withApi = createElement(ApiProvider, { apiUrl: options.apiUrl, fetch: options.fetch, children: node });
  const withQueries = createElement(QueryClientProvider, { client: queryClient, children: withApi });
  root.render(createElement(Theme, { theme: hexlodeTheme, mode: "light", children: withQueries }));
  return {
    container,
    unmount() {
      root.unmount();
      container.remove();
      queryClient.clear();
    },
  };
}

/** The button whose accessible text is `label`, anywhere on the page (dialogs render outside). */
export function button(label: string): HTMLButtonElement | null {
  return (
    [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (element) => element.getAttribute("aria-label") === label || element.textContent?.trim() === label,
    ) ?? null
  );
}

export function link(label: string): HTMLAnchorElement | null {
  return (
    [...document.querySelectorAll<HTMLAnchorElement>("a")].find(
      (element) => element.getAttribute("aria-label") === label || element.textContent?.trim() === label,
    ) ?? null
  );
}

/** Types into a controlled input the way a person would, so React sees the change. */
export function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export function inputLabelled(label: string): HTMLInputElement | HTMLTextAreaElement | null {
  const byAria = document.querySelector<HTMLInputElement>(
    `input[aria-label="${label}"], textarea[aria-label="${label}"]`,
  );
  if (byAria) return byAria;
  const labelElement = [...document.querySelectorAll("label")].find((element) =>
    element.textContent?.trim().startsWith(label),
  );
  const id = labelElement?.getAttribute("for");
  return id ? document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${CSS.escape(id)}`) : null;
}
