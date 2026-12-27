import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { Step, Steps } from "fumadocs-ui/components/steps";
import defaultComponents from "fumadocs-ui/mdx";

import { DocIcon } from "#/features/docs/doc-icon";
import { DropDemo } from "#/features/docs/drop-demo";
import { NodeSettings } from "#/features/docs/node-settings";
import { PipelineExample } from "#/features/docs/pipeline-example";

/** What the docs' files may use besides Markdown. */
export const MDX_COMPONENTS = {
  ...defaultComponents,
  Accordion,
  Accordions,
  DocIcon,
  DropDemo,
  NodeSettings,
  PipelineExample,
  Step,
  Steps,
};
