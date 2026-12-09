/**
 * The web app's stand-in for Bun's types. srvx, the server layer under TanStack Start, imports
 * "bun" in its declarations for its Bun adapter. Without this, TypeScript finds the API's
 * @types/bun in pnpm's hoisted node_modules, and Bun's globals replace the DOM's `fetch` across
 * the app. The web app never runs on Bun, so these types stay opaque. tsconfig.json points "bun"
 * here.
 */
export declare namespace Serve {
  type Options<_WebSocketData> = Readonly<Record<string, unknown>>;
}

export type Server<_WebSocketData> = Readonly<Record<string, unknown>>;
