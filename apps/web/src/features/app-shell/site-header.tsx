import { Icon } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { TopNav, TopNavHeading, TopNavItem } from "@astryxdesign/core/TopNav";

import { REPOSITORY_URL } from "#/features/app-shell/constants";
import { GitHubMark } from "#/features/app-shell/github-mark";
import { HexlodeMark } from "#/features/app-shell/hexlode-mark";
import type { PageShape } from "#/features/app-shell/pages";
import { OfflineBadge } from "#/features/offline/offline-badge";
import { ColourModeMenu } from "#/features/theme/colour-mode-menu";

const WIDTHS: Record<PageShape, string> = {
  studio: "px-1",
  tool: "mx-auto w-full max-w-[1800px] px-1 sm:px-4",
  column: "mx-auto w-full max-w-[calc(1080px_+_48px)] px-1 sm:px-4",
};

/**
 * The top bar: the name, which links home, and the Studio; then a badge while offline, GitHub and
 * the colour mode. It stays mounted while pages change, and lines up with the page under it.
 */
export function SiteHeader({ shape }: { shape: PageShape }) {
  return (
    <header className="border-border bg-surface sticky top-0 z-40 border-b">
      <div className={WIDTHS[shape]}>
        <TopNav
          label="Main navigation"
          heading={<TopNavHeading heading="Hexlode" headingHref="/" logo={<HexlodeMark />} />}
          startContent={<TopNavItem label="Studio" href="/studio" isSelected={shape === "studio"} />}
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
