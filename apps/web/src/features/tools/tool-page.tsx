import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Heading, Text } from "@astryxdesign/core/Text";
import { ArrowRight, ChevronLeft, Workflow } from "lucide-react";
import type { ReactNode } from "react";

import { PAGE_FRAME } from "#/features/app-shell/constants";
import { IconTile } from "#/features/app-shell/icon-tile";
import { guideOf } from "#/features/guides/list";
import { EngineGate } from "#/features/runs/engine-unavailable";
import { toolEntry } from "#/features/tools/catalogue";
import { TOOL_GUIDES } from "#/features/tools/constants";
import type { ToolId } from "#/features/tools/types";

/**
 * The frame every tool page shares, whether a quick tool, a built-in tool or a saved pipeline: a
 * compact header with its name and one line, the tool, then a line on what it costs and its guide. On
 * a wide window the tool takes the rest of the screen, so its run button is always in view.
 */
export function ToolPageFrame({
  tool,
  title,
  description,
  actions,
  children,
}: {
  /** The tool as the tools list shows it. A pipeline of someone's own has none. */
  tool?: ToolId;
  title: string;
  description: ReactNode;
  /** Small buttons beside the description, such as Open in the Studio. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const entry = tool ? toolEntry(tool) : undefined;
  const guide = guideOf((tool && TOOL_GUIDES[tool]) ?? "");
  return (
    // The top bar is a little under 4rem tall. On a tall screen the tool stops growing, or it gets
    // taller than it is wide.
    <div
      className={`${PAGE_FRAME} flex flex-1 flex-col gap-4 px-4 pt-3 pb-4 sm:px-6 lg:h-[calc(100dvh-4rem)] lg:max-h-[1040px] lg:min-h-[640px] lg:flex-none`}
    >
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-80 flex-col gap-2">
          <Link href="/" type="supporting" color="secondary" isStandalone>
            <span className="inline-flex items-center gap-1">
              <Icon icon={ChevronLeft} size="sm" color="inherit" />
              All tools
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <IconTile icon={entry?.icon ?? Workflow} tone={entry?.tone} />
            <div className="flex min-w-0 flex-col">
              <Heading level={1}>{title}</Heading>
              {typeof description === "string" ? <Text type="supporting">{description}</Text> : description}
            </div>
          </div>
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <EngineGate>{children}</EngineGate>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <Text type="supporting">Free, with no account. It works on your device, without uploading your images.</Text>
        {guide ? (
          <Link href={`/guides/${guide.slug}`} type="supporting" color="secondary" isStandalone>
            <span className="inline-flex items-center gap-1">
              Guide: {guide.title}
              <Icon icon={ArrowRight} size="sm" color="inherit" />
            </span>
          </Link>
        ) : null}
      </div>
    </div>
  );
}
