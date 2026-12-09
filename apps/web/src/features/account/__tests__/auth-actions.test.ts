import { describe, expect, it } from "vite-plus/test";

import { authError, signInErrorMessage } from "#/features/account/auth-actions";

describe("signInErrorMessage", () => {
  it("explains a sign-in that would join an account the provider has not verified the email of", () => {
    expect(signInErrorMessage("account_not_linked")).toBe(
      "This email already belongs to an account with another sign-in method, and this provider has not verified it. Sign in with the method you used before.",
    );
  });

  it("names other codes as they came", () => {
    expect(signInErrorMessage("state_mismatch")).toBe("Sign-in did not finish (state_mismatch). Try again.");
  });
});

describe("Better Auth errors", () => {
  it("treats a closed passkey prompt as no error", () => {
    expect(authError({ code: "AUTH_CANCELLED", status: 400, statusText: "Bad Request" })).toBeNull();
    expect(authError({ code: "ERROR_CEREMONY_ABORTED", status: 400, statusText: "Bad Request" })).toBeNull();
  });

  it("explains a sign-in method this server does not offer", () => {
    const error = authError({ status: 404, statusText: "Not Found" });
    expect(error?.code).toBe("HTTP_404");
    expect(error?.message).toBe("This sign-in method is not available on this server.");
  });

  it("keeps the message and code the server sent", () => {
    const error = authError({
      code: "INVALID_ORIGIN",
      message: "Invalid origin",
      status: 403,
      statusText: "Forbidden",
    });
    expect(error).toMatchObject({ status: 403, code: "INVALID_ORIGIN", message: "Invalid origin" });
  });

  it("replaces a message that carries markup with a sentence of the app's own", () => {
    const error = authError({
      code: "INVALID_ORIGIN",
      message: '<a href="javascript:alert(1)">Sign in here</a>',
      status: 403,
      statusText: "Forbidden",
    });
    expect(error?.code).toBe("INVALID_ORIGIN");
    expect(error?.message).toBe("Sign-in did not work. Try again.");
  });
});
