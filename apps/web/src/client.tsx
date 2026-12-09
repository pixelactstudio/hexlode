import { StartClient } from "@tanstack/react-start/client";
import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

import { registerServiceWorker } from "#/features/offline/register";
import { PUBLIC_CONFIG_META } from "#/features/usage/constants";
import { startAnalytics } from "#/features/usage/usage";
import { parsePublicConfigJson } from "#/features/usage/validators";

// PostHog starts before hydration, as its guide asks, from the settings the server wrote into the
// page, so error tracking sees errors thrown while hydrating. It loads on its own, so a content
// blocker cannot stop the app.
const config = parsePublicConfigJson(
  document.querySelector(`meta[name="${PUBLIC_CONFIG_META}"]`)?.getAttribute("content"),
);
void startAnalytics(config);

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <StartClient />
    </StrictMode>,
  );
});

registerServiceWorker();
