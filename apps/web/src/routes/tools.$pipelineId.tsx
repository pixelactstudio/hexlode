import { createFileRoute, redirect } from "@tanstack/react-router";

import { BuiltInToolPage } from "#/features/built-in-tools/built-in-tool-page";
import { builtInTool, isBuiltInToolSlug } from "#/features/built-in-tools/tools";
import { PipelineToolPage } from "#/features/pipeline-tools/pipeline-tool-page";
import { breadcrumbData, pageHead } from "#/features/seo/head";

/** Tools that are gone. The Studio's Pad and Favicon nodes do their jobs, so old links go there. */
const RETIRED_TOOLS = new Set(["instagram-no-crop", "favicon-generator"]);

export const Route = createFileRoute("/tools/$pipelineId")({
  beforeLoad: ({ params }) => {
    if (RETIRED_TOOLS.has(params.pipelineId)) {
      throw redirect({ to: "/studio", search: { pipeline: undefined }, statusCode: 301 });
    }
  },
  head: ({ params }) => {
    if (isBuiltInToolSlug(params.pipelineId)) {
      const { meta, links } = pageHead(params.pipelineId);
      return {
        meta: [...meta, { "script:ld+json": breadcrumbData(params.pipelineId) }],
        links,
      };
    }
    // A saved pipeline lives in one browser, so its address means nothing to search engines.
    return { meta: [{ title: "Your tool | Hexlode" }, { name: "robots", content: "noindex" }] };
  },
  component: ToolRoute,
});

function ToolRoute() {
  const { pipelineId } = Route.useParams();
  const tool = builtInTool(pipelineId);
  return tool ? <BuiltInToolPage tool={tool} /> : <PipelineToolPage pipelineId={pipelineId} />;
}
