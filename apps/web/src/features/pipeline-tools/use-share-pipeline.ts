import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { createElement } from "react";

import {
  exportPipelineFile,
  type NamedPipeline,
  pipelineFileName,
  PipelineLinkTooLong,
  pipelineLinkUrl,
} from "@hexlode/format";
import { linkTooLongMessage } from "#/features/pipelines/link-message";
import { track } from "#/features/usage/usage";
import { downloadBlob } from "#/lib/download";

/** Downloads a pipeline as a .hexlode file, or as `.hexlode.json` for code that imports it. */
export function downloadPipelineFile(named: NamedPipeline, suffix: "" | ".json" = "") {
  const text = exportPipelineFile(named);
  downloadBlob(new Blob([text], { type: "application/json" }), pipelineFileName(named.name) + suffix);
  track("pipeline_file", { action: "export", result: "ok", nodeCount: named.pipeline.nodes.length });
}

/** Copies a pipeline link for a pipeline and says how it went. */
export function useSharePipeline() {
  const showToast = useToast();
  return async (named: NamedPipeline) => {
    const nodeCount = named.pipeline.nodes.length;
    let url: string;
    try {
      url = await pipelineLinkUrl(window.location.origin, named);
    } catch (reason) {
      const tooLong = reason instanceof PipelineLinkTooLong;
      // An error toast stays until dismissed, so there is time to take the file.
      const dismiss = showToast({
        body: tooLong ? linkTooLongMessage(named) : "The link could not be made.",
        type: "error",
        uniqueID: "pipeline-link",
        endContent: tooLong
          ? createElement(Button, {
              label: "Download file",
              size: "sm",
              onClick: () => {
                downloadPipelineFile(named);
                dismiss();
              },
            })
          : undefined,
      });
      track("pipeline_link", {
        action: "copy",
        result: "error",
        nodeCount,
        errorCode: tooLong ? "too_long" : "unknown",
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      showToast({
        body: "The browser did not allow copying. Try again, or download the .hexlode file.",
        type: "error",
        uniqueID: "pipeline-link",
      });
      track("pipeline_link", { action: "copy", result: "error", nodeCount, errorCode: "clipboard" });
      return;
    }
    showToast({
      body: "Link copied. Anyone who opens it gets this pipeline as a tool; images are not in it.",
      uniqueID: "pipeline-link",
    });
    track("pipeline_link", { action: "copy", result: "ok", nodeCount });
  };
}
