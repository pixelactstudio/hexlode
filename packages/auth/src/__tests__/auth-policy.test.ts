import { describe, expect, test } from "vite-plus/test";

import { isPublicAuthHttpPath, PUBLIC_AUTH_HTTP_PATHS, readAuthRelativePath } from "../auth-policy";

describe("auth HTTP allowlist", () => {
  test.each([
    "/ok",
    "/get-session",
    "/sign-out",
    "/sign-in/social",
    "/callback/github",
    "/callback/google",
    "/passkey/generate-authenticate-options",
    "/passkey/verify-authentication",
    "/passkey/delete-passkey",
  ])("lets %s through", (path) => {
    expect(isPublicAuthHttpPath(path)).toBe(true);
  });

  test.each([
    "/api-key/create",
    "/api-key/list",
    "/api-key/delete",
    "/api-key/verify",
    "/sign-in/email",
    "/sign-up/email",
    "/delete-user",
    "/list-sessions",
    "/callback/github/extra",
    "/callback/",
    "/sign-in/social/../../api-key/create",
    "",
  ])("answers 404 to %s", (path) => {
    expect(isPublicAuthHttpPath(path)).toBe(false);
  });

  test("never lists an API key endpoint", () => {
    expect(PUBLIC_AUTH_HTTP_PATHS.filter((path) => path.startsWith("/api-key"))).toEqual([]);
  });
});

describe("readAuthRelativePath", () => {
  test("strips the base path and a trailing slash", () => {
    expect(readAuthRelativePath("https://api.example.com/api/auth/sign-in/social/")).toBe("/sign-in/social");
  });

  test("ignores the query string", () => {
    expect(readAuthRelativePath("https://api.example.com/api/auth/callback/github?code=abc&state=def")).toBe(
      "/callback/github",
    );
  });

  test("does not strip a path that only starts with the base path's letters", () => {
    expect(readAuthRelativePath("https://api.example.com/api/authority/ok")).toBe("/api/authority/ok");
  });
});
