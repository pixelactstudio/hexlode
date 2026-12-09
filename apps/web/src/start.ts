import { createMiddleware, createStart } from "@tanstack/react-start";

import { reportingErrors, startServerReports } from "#/features/usage/server-reports";

// Errors from page requests and server functions go to PostHog error tracking, then on to the
// framework unchanged. The reports run only on the server: the browser bundle leaves them out.
const requestErrors = createMiddleware().server(({ next, request, pathname, handlerType }) =>
  reportingErrors(
    startServerReports(),
    () => next(),
    () => ({
      source: "request",
      handler: handlerType,
      method: request.method,
      path: pathname,
    }),
  ),
);

const functionErrors = createMiddleware({ type: "function" }).server(({ next, method, serverFnMeta }) =>
  reportingErrors(
    startServerReports(),
    () => next(),
    () => ({
      source: "server_function",
      method,
      function: serverFnMeta.name,
    }),
  ),
);

// First in each list, so they see every error the other middleware and handlers throw.
export const startInstance = createStart(() => ({
  requestMiddleware: [requestErrors],
  functionMiddleware: [functionErrors],
}));
