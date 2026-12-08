import { useToast } from "@astryxdesign/core/Toast";

import { isCustomNodeType, type NamedPipeline, PipelineLinkTooLong, pipelineLinkUrl } from "@hexlode/format";

import { dropEmbedSnippet } from "#/features/studio/embed-snippet";
import { track } from "#/features/usage/usage";

const TOAST_ID = "pipeline-embed";

/**
 * Copies the HTML that embeds a pipeline on a website with Drop, and says how it went. A pipeline
 * too large for a link, or one with custom nodes, which Drop does not run, is refused with a reason.
 */
export function useEmbedPipeline() {
  const showToast = useToast();
  return async (named: NamedPipeline) => {
    const nodeCount = named.pipeline.nodes.length;
    const refuse = (body: string, errorCode: string) => {
      showToast({ body, type: "error", uniqueID: TOAST_ID });
      track("pipeline_link", { action: "embed", result: "error", nodeCount, errorCode });
    };
    if (named.pipeline.nodes.some((node) => isCustomNodeType(node.type))) {
      refuse("Drop runs built-in nodes only, so this pipeline cannot be embedded yet.", "custom_nodes");
      return;
    }
    let link: string;
    try {
      link = await pipelineLinkUrl(window.location.origin, named);
    } catch (reason) {
      if (reason instanceof PipelineLinkTooLong) {
        refuse(
          "This pipeline is too large for a link, so it cannot go in the snippet. Export the .hexlode file, serve it from your website and put its address in the pipeline attribute.",
          "too_long",
        );
      } else {
        refuse("The snippet could not be made.", "unknown");
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(dropEmbedSnippet(link));
    } catch {
      refuse("The browser did not allow copying. Try again.", "clipboard");
      return;
    }
    showToast({
      body: "Snippet copied. Paste it into a form on your website: images are processed on each visitor’s device before the form uploads them.",
      uniqueID: TOAST_ID,
    });
    track("pipeline_link", { action: "embed", result: "ok", nodeCount });
  };
}
