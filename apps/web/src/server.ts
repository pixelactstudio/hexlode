import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { startServerReports } from "#/features/usage/server-reports";

// Starts before the first request, so console output from start-up reaches PostHog Logs too.
startServerReports();

export default createServerEntry({
  fetch(request: Request) {
    return handler.fetch(request);
  },
});
