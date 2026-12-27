/** Diagrams for the docs and guides, written as steps in MDX. They stack on a phone. */
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

import { IconTile, type Tone } from "#/features/app-shell/icon-tile";
import { DOC_ICONS, type DocIconName } from "#/features/docs/doc-icons";

/** Steps joined by arrows. A `FlowGroup` can stand among them. */
export function Flow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <figure className="not-prose my-6" aria-label={label}>
      <ol className="border-border bg-card m-0 flex list-none flex-col items-stretch gap-2 rounded-lg border p-4 md:flex-row">
        {children}
      </ol>
      <figcaption className="text-secondary mt-2 text-center text-sm">{label}</figcaption>
    </figure>
  );
}

/** Points right between steps in a row, and down between steps in a stack. The first has none. */
function Arrow() {
  return (
    <span aria-hidden="true" data-arrow className="text-secondary flex shrink-0 items-center justify-center">
      <ArrowRight className="size-4 rotate-90 md:rotate-0" />
    </span>
  );
}

const ITEM = "flex min-w-0 flex-1 flex-col gap-2 md:flex-row [&:first-child>[data-arrow]]:hidden";

export function FlowStep({
  icon,
  tone = "gray",
  title,
  children,
}: {
  icon: DocIconName;
  tone?: Tone;
  title: string;
  children?: ReactNode;
}) {
  return (
    <li className={ITEM}>
      <Arrow />
      <div className="border-border bg-surface flex min-w-0 flex-1 items-center gap-3 rounded-md border p-3 md:flex-col md:items-start">
        <IconTile icon={DOC_ICONS[icon]} tone={tone} size="sm" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-primary text-sm font-medium">{title}</span>
          <div className="text-secondary text-xs leading-relaxed [&_p]:m-0 [&_p]:text-xs [&_p]:text-inherit">
            {children}
          </div>
        </div>
      </div>
    </li>
  );
}

/** Steps that happen in one place, such as the visitor's device, inside a named outline. */
export function FlowGroup({
  title,
  span = 2,
  isParallel = false,
  children,
}: {
  title: string;
  /** How wide it is next to a single step. */
  span?: number;
  /** The steps happen side by side, not one after another, so no arrows join them. */
  isParallel?: boolean;
  children: ReactNode;
}) {
  return (
    <li className={ITEM} style={{ flexGrow: span }}>
      <Arrow />
      <div className="border-border-strong flex min-w-0 flex-1 flex-col gap-2 rounded-md border border-dashed p-2">
        <span className="text-secondary px-1 text-xs font-medium">{title}</span>
        <ol
          className={`m-0 flex flex-1 list-none flex-col items-stretch gap-2 p-0 md:flex-row ${isParallel ? "[&_[data-arrow]]:hidden" : ""}`}
        >
          {children}
        </ol>
      </div>
    </li>
  );
}
