import type { ComponentType, SVGProps } from "react";

import type { Tone } from "#/features/app-shell/icon-tile";
import type { BuiltInToolSlug } from "#/features/built-in-tools/types";
import type { QuickTool } from "#/features/quick-tools/tools";

/** A quick tool's name or a built-in tool's slug. Both are tools to the person using them. */
export type ToolId = QuickTool | BuiltInToolSlug;

/** One tool in the tools list: where it opens and how it is named. */
export interface ToolEntry {
  id: ToolId;
  name: string;
  /** One short line, shown under the name. */
  summary: string;
  href: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** Its group's colour. */
  tone: Tone;
}

/** A heading in the tools list with the tools under it, in order. */
export interface ToolGroup {
  label: string;
  /** The colour of its tools' icons: the one the Studio gives nodes that do the same job. */
  tone: Tone;
  tools: readonly ToolId[];
}
