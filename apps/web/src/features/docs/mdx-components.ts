import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { Step, Steps } from "fumadocs-ui/components/steps";
import defaultComponents from "fumadocs-ui/mdx";

import { BeforeAfter } from "#/features/docs/before-after";
import { DocIcon } from "#/features/docs/doc-icon";
import { DropDemo } from "#/features/docs/drop-demo";
import { Flow, FlowGroup, FlowStep } from "#/features/docs/flow";
import { NodeSettings } from "#/features/docs/node-settings";
import { PipelineExample } from "#/features/docs/pipeline-example";
import { Shot, Shots } from "#/features/docs/shots";
import { SizeBars } from "#/features/docs/size-bars";

/** What the files of the docs and the guides may use besides Markdown. */
export const MDX_COMPONENTS = {
  ...defaultComponents,
  Accordion,
  Accordions,
  BeforeAfter,
  DocIcon,
  DropDemo,
  Flow,
  FlowGroup,
  FlowStep,
  NodeSettings,
  PipelineExample,
  Shot,
  Shots,
  SizeBars,
  Step,
  Steps,
};
