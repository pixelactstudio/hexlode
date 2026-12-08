import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { testUtils } from "better-auth/plugins";

import type { relationalDb } from "@hexlode/database/client";
import { account, session, user, verification } from "@hexlode/database/schema";

import { authEnv } from "../env";
import { AUTH_BASE_PATH } from "./index";

/**
 * A Better Auth instance for tests that shares the API's secret, base URL and tables, so the
 * sessions it creates are the ones the API accepts.
 */
export function createTestAuth(database: typeof relationalDb) {
  const env = authEnv();
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: AUTH_BASE_PATH,
    database: drizzleAdapter(database, { provider: "pg", schema: { user, session, account, verification } }),
    plugins: [testUtils()],
  });
}

export type TestAuth = ReturnType<typeof createTestAuth>;

export interface SeedUserOptions {
  email?: string;
  name?: string;
}

export async function seedUser(auth: TestAuth, options: SeedUserOptions = {}) {
  const ctx = await auth.$context;
  const created = ctx.test.createUser({
    email: options.email ?? `person-${randomUUID()}@example.com`,
    name: options.name ?? "Test Person",
    emailVerified: true,
  });
  return ctx.test.saveUser(created);
}

/** A `Cookie` header that signs a request in as the user, through a new session. */
export async function sessionCookieFor(auth: TestAuth, userId: string): Promise<string> {
  const ctx = await auth.$context;
  const cookies = await ctx.test.getCookies({ userId });
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}
