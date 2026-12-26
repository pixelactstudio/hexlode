/**
 * The analytics settings the build wrote in (see `vite.config.ts`). A build without them, and the
 * tests, get none, so nothing is sent.
 */
import type { PublicConfig } from "#/features/usage/types";

declare const HEXLODE_PUBLIC_CONFIG: PublicConfig | undefined;

export const publicConfig: PublicConfig = typeof HEXLODE_PUBLIC_CONFIG === "undefined" ? {} : HEXLODE_PUBLIC_CONFIG;
