import { Icon } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { TopNav, TopNavHeading, TopNavItem } from "@astryxdesign/core/TopNav";

import { REPOSITORY_URL } from "#/features/app-shell/constants";
import { GitHubMark } from "#/features/app-shell/github-mark";
import { HexlodeMark } from "#/features/app-shell/hexlode-mark";
import type { FramePage } from "#/features/app-shell/pages";
import { OfflineBadge } from "#/features/offline/offline-badge";
import { ColourModeMenu } from "#/features/theme/colour-mode-menu";

/** Pages under their own top bar item, or none, rather than under Tools. */
const NOT_TOOL_PAGES: ReadonlySet<FramePage> = new Set(["studio", "privacy", "other"]);

/**
 * The top bar: the name, Tools and the Studio; then a badge while offline, GitHub and the colour
 * mode. It stays mounted while pages change. On the Studio it spans the window.
 */
export function SiteHeader({ page }: { page: FramePage }) {
  const isStudio = page === "studio";
  return (
    <header className="border-border bg-surface sticky top-0 z-40 border-b">
      <div className={isStudio ? "px-1" : "mx-auto w-full max-w-[calc(1080px_+_48px)] px-1 sm:px-4"}>
        <TopNav
          label="Main navigation"
          heading={<TopNavHeading heading="Hexlode" headingHref="/" logo={<HexlodeMark />} />}
          startContent={
            <HStack gap={1} vAlign="center">
              <TopNavItem label="Tools" href="/" isSelected={!NOT_TOOL_PAGES.has(page)} />
              <TopNavItem label="Studio" href="/studio" isSelected={isStudio} />
            </HStack>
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
            </HStack>
          }
        />
      </div>
    </header>
  );
}
