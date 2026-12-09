import { createFileRoute } from "@tanstack/react-router";

import { AutopilotPage } from "#/features/autopilot/autopilot-page";

export const Route = createFileRoute("/autopilot")({
  // Rules live in the browser that made them, so the page means nothing to search engines.
  head: () => ({
    meta: [{ title: "Autopilot | Hexlode" }, { name: "robots", content: "noindex" }],
  }),
  component: AutopilotPage,
});
