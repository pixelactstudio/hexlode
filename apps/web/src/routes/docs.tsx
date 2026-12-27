import { createFileRoute, Outlet } from "@tanstack/react-router";

import { DocsFrame } from "#/features/docs/docs-frame";

export const Route = createFileRoute("/docs")({ component: Docs });

function Docs() {
  return (
    <DocsFrame>
      <Outlet />
    </DocsFrame>
  );
}
