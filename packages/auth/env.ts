import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

import { CLIENT_IP_HEADERS } from "./src/client-ip";

const optionalSecret = z.string().min(1).optional();

/** The settings Better Auth needs. A social provider is on only when both of its values are set. */
export function authEnv() {
  return createEnv({
    server: {
      BETTER_AUTH_SECRET: z.string().min(32),
      BETTER_AUTH_URL: z.url(),
      GITHUB_CLIENT_ID: optionalSecret,
      GITHUB_CLIENT_SECRET: optionalSecret,
      GOOGLE_CLIENT_ID: optionalSecret,
      GOOGLE_CLIENT_SECRET: optionalSecret,
      PASSKEY_RP_ID: z.string().min(1).optional(),
      CLIENT_IP_HEADER: z.enum(CLIENT_IP_HEADERS).optional(),
    },
    runtimeEnv: process.env,
    emptyStringAsUndefined: true,
    skipValidation: !!process.env.SKIP_ENV_VALIDATION,
    createFinalSchema: (shape) =>
      z
        .object(shape)
        .refine((values) => !values.GITHUB_CLIENT_ID === !values.GITHUB_CLIENT_SECRET, {
          message: "GitHub sign-in needs both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET",
          path: ["GITHUB_CLIENT_ID"],
        })
        .refine((values) => !values.GOOGLE_CLIENT_ID === !values.GOOGLE_CLIENT_SECRET, {
          message: "Google sign-in needs both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
          path: ["GOOGLE_CLIENT_ID"],
        }),
  });
}
