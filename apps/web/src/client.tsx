import { isNotFound, isRedirect } from "@tanstack/react-router";
import { StartClient } from "@tanstack/react-start/client";
import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

import { registerServiceWorker } from "#/features/offline/register";
import { publicConfig } from "#/features/usage/public-config";
import { reportError, startAnalytics } from "#/features/usage/usage";

// PostHog starts before hydration, as its guide asks, so error tracking sees errors thrown while
// hydrating. It loads on its own, so a content blocker cannot stop the app.
void startAnalytics(publicConfig);

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <StartClient />
    </StrictMode>,
    {
      // The router's error boundaries catch render errors, which then never reach the window.
      onCaughtError(error) {
        console.error(error);
        if (!isNotFound(error) && !isRedirect(error)) reportError(error, { source: "render" });
      },
    },
  );
});

registerServiceWorker();
