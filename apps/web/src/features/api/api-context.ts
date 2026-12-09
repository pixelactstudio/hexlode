import { createContext, useContext } from "react";

import type { ApiConnection } from "#/features/api/types";

/** The API connection, or null when this deployment has no API (`VITE_API_URL` is unset). */
export const ApiContext = createContext<ApiConnection | null>(null);

/** The API connection, or null when there is none. Hub, account and sign-in surfaces hide on null. */
export function useApi(): ApiConnection | null {
  return useContext(ApiContext);
}

/** Whether this deployment talks to an API. Without one, nothing calls the network for accounts. */
export function useIsApiConfigured(): boolean {
  return useApi() !== null;
}

/** Whether an API address is set, for code outside React, such as route `head` functions. */
export function isApiConfigured(apiUrl: string | undefined): apiUrl is string {
  return typeof apiUrl === "string" && apiUrl.length > 0;
}

/** The API connection, for components that only render when one exists. */
export function useApiConnection(): ApiConnection {
  const api = useApi();
  if (!api) throw new Error("This part of the app needs VITE_API_URL to be set.");
  return api;
}
