import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";

import { PageColumn } from "#/features/app-shell/page-column";

/** Shown at Hub and account addresses on a deployment without an API. */
export function ApiUnavailable() {
  return (
    <PageColumn>
      <EmptyState
        title="Page not found"
        description="The Hub and accounts are not set up on this server. Every tool and the Studio still work."
        actions={<Button label="Go to the tools" variant="secondary" href="/" />}
      />
    </PageColumn>
  );
}
