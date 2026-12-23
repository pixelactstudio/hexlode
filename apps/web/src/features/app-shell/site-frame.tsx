import { useRouterState } from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

import { pageShape } from "#/features/app-shell/pages";
import { SiteFooter } from "#/features/app-shell/site-footer";
import { SiteHeader } from "#/features/app-shell/site-header";

/**
 * The frame around every page: the top bar, the page and the footer. It lives in the root route,
 * so the top bar stays mounted while pages change. The Studio fills the window and has no footer.
 * Animations follow the system's reduced motion setting.
 */
export function SiteFrame({ children }: { children: ReactNode }) {
  const shape = useRouterState({ select: (state) => pageShape(state.location.pathname) });
  const isStudio = shape === "studio";
  return (
    <MotionConfig reducedMotion="user">
      <div className={`bg-surface flex flex-col ${isStudio ? "h-dvh" : "min-h-dvh"}`}>
        <SiteHeader shape={shape} />
        <main className={`flex flex-1 flex-col ${isStudio ? "min-h-0" : ""}`}>{children}</main>
        {isStudio ? null : <SiteFooter shape={shape} />}
      </div>
    </MotionConfig>
  );
}
