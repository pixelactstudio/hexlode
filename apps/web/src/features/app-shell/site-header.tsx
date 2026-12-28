import { Icon } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { TopNav, TopNavHeading, TopNavItem } from "@astryxdesign/core/TopNav";
import { useRouterState } from "@tanstack/react-router";

import { PAGE_FRAME, REPOSITORY_URL } from "#/features/app-shell/constants";
import { GitHubMark } from "#/features/app-shell/github-mark";
import { HexlodeMark } from "#/features/app-shell/hexlode-mark";
import type { PageShape } from "#/features/app-shell/pages";
import { PhoneMenu } from "#/features/app-shell/phone-menu";
import { HEADER_LINKS } from "#/features/app-shell/site-links";
import { ToolsMenu } from "#/features/app-shell/tools-menu";
import { OfflineBadge } from "#/features/offline/offline-badge";
import { ColourModeMenu } from "#/features/theme/colour-mode-menu";

/** The link the page belongs to: the longest one its address starts with. */
function currentLink(path: string) {
  return HEADER_LINKS.filter(({ href }) => path === href || path.startsWith(`${href}/`)).toSorted(
    (a, b) => b.href.length - a.href.length,
  )[0]?.href;
}

/**
 * The top bar: the name, which links home, the tools, the Studio and the docs; then a badge while
 * offline, GitHub and the colour mode. On a phone the links are in a menu. It stays mounted and in
 * place while pages change; only in the Studio it spans the window, as the Studio's own bars do.
 */
export function SiteHeader({ shape }: { shape: PageShape }) {
  const path = useRouterState({ select: (state) => state.location.pathname });
  // The app shell is served at other addresses than it was rendered for, and only the page's shape
  // is corrected before hydrating, so the current link follows the shape. No tool has a link here.
  const current = shape === "studio" ? "/studio" : shape === "tool" ? undefined : currentLink(path);
  return (
    <header className="border-border bg-surface sticky top-0 z-40 border-b">
      {/* The bar's items have 8px of their own on each side, so the logo stands over the page's edge. */}
      <div className={shape === "studio" ? "px-1" : `${PAGE_FRAME} sm:px-2`}>
        <TopNav
          label="Main navigation"
          heading={<TopNavHeading heading="Hexlode" headingHref="/" logo={<HexlodeMark />} />}
          startContent={
            <div className="hidden items-center gap-1 md:flex">
              {/* A new page gets a new menu, so the one just used closes. */}
              <ToolsMenu key={path} />
              {HEADER_LINKS.map(({ label, href }) => (
                <TopNavItem key={href} label={label} href={href} isSelected={href === current} />
              ))}
            </div>
          }
          endContent={
            <HStack gap={1} vAlign="center">
              <OfflineBadge />
              <TopNavItem
                label="Hexlode on GitHub"
                href={REPOSITORY_URL}
                icon={<Icon icon={GitHubMark} size="sm" />}
                isIconOnly
              />
              <ColourModeMenu />
              <div className="md:hidden">
                <PhoneMenu />
              </div>
            </HStack>
          }
        />
      </div>
    </header>
  );
}
