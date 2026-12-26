import { useRouterState } from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

import { pageShape } from "#/features/app-shell/pages";
import { SiteFooter } from "#/features/app-shell/site-footer";
import { SiteHeader } from "#/features/app-shell/site-header";
import { useHydrated } from "#/lib/browser-value";

/**
 * The frame around every page: the top bar, the page and the footer. It lives in the root route,
 * so the top bar stays mounted while pages change. The Studio fills the window and has no footer.
 * Animations follow the system's reduced motion setting.
 */
export function SiteFrame({ children }: { children: ReactNode }) {
  const current = useRouterState({ select: (state) => pageShape(state.location.pathname) });
  const hydrated = useHydrated();
  // The app shell is prerendered for no address in particular and then served for a tool's, so
  // hydrating repeats the shape the served page has, and only then takes the address's.
  const served =
    hydrated || typeof document === "undefined"
      ? undefined
      : (document.querySelector<HTMLElement>("[data-page-shape]")?.dataset.pageShape as typeof current | undefined);
  const shape = served ?? current;
  const isStudio = shape === "studio";
  return (
    <MotionConfig reducedMotion="user">
      <div
        data-page-shape={shape}
        // The early drop script in the head stands down once this shows.
        data-hydrated={hydrated || undefined}
        className={`bg-surface flex flex-col ${isStudio ? "h-dvh" : "min-h-dvh"}`}
      >
        <SiteHeader shape={shape} />
        <main className={`flex flex-1 flex-col ${isStudio ? "min-h-0" : ""}`}>{children}</main>
        {isStudio ? null : <SiteFooter shape={shape} />}
      </div>
    </MotionConfig>
  );
}
