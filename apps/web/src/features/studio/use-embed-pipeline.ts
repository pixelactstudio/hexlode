import { useToast } from "@astryxdesign/core/Toast";

import { type NamedPipeline, pipelineCode, PipelineLinkTooLong } from "@hexlode/format";

import { track } from "#/features/usage/usage";

const TOAST_ID = "pipeline-embed";

/** Copies the pipeline code, or HTML holding it, and says how it went. */
export function useEmbedPipeline() {
  const showToast = useToast();
  return async (named: NamedPipeline, text: (code: string) => string, copied: string) => {
    const nodeCount = named.pipeline.nodes.length;
    const refuse = (body: string, errorCode: string) => {
      showToast({ body, type: "error", uniqueID: TOAST_ID });
      track("pipeline_link", { action: "embed", result: "error", nodeCount, errorCode });
    };
    let code: string;
    try {
      code = await pipelineCode(named);
    } catch (reason) {
      if (reason instanceof PipelineLinkTooLong) {
        refuse("This pipeline is over 2 MB, more than the SDK loads. Use a smaller logo.", "too_long");
      } else {
        refuse("The pipeline code could not be made.", "unknown");
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(text(code));
    } catch {
      refuse("The browser did not allow copying. Try again.", "clipboard");
      return;
    }
    showToast({ body: copied, uniqueID: TOAST_ID });
    track("pipeline_link", { action: "embed", result: "ok", nodeCount });
  };
}
