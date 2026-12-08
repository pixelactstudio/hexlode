/**
 * Runs Autopilot's files with the same plumbing as every other page: a run controller per rule,
 * so its workers stay warm between looks, with every Output node delivering into the rule's
 * output folder.
 */
import type { NodeRegistry } from "@hexlode/core/engine";
import type { InputFile } from "@hexlode/core/images";
import type { Pipeline, PipelineRequirements } from "@hexlode/format";
import type { FolderTarget } from "@hexlode/host-browser";

import type { PassResult } from "#/features/autopilot/types";
import type { CustomNodeLoader } from "#/features/custom-nodes/loader";
import { createRunController, type RunController } from "#/features/runs/run-controller";

/** `customNodes` loads the custom nodes a rule's pipeline uses before each run. */
export function createFileRunner(registry: NodeRegistry, customNodes?: CustomNodeLoader) {
  const controllers = new Map<string, RunController>();
  return {
    async run(
      ruleId: string,
      pipeline: Pipeline,
      files: InputFile[],
      output: FolderTarget,
      requires?: PipelineRequirements,
    ): Promise<PassResult> {
      let controller = controllers.get(ruleId);
      if (!controller) {
        controller = createRunController({ registry, surface: "autopilot", customNodes });
        controllers.set(ruleId, controller);
      }
      await controller.clearFiles();
      await controller.setPipeline(pipeline, requires);
      await controller.addFiles(files);
      const prepared = controller.getState();
      const refused = prepared.refused.length;
      if (prepared.error) return { written: 0, failed: 0, refused, error: prepared.error };
      if (prepared.sources.length === 0) return { written: 0, failed: 0, refused };
      const folders = new Map<string, FolderTarget>(
        pipeline.nodes
          .filter((node) => registry.get(node.type)?.delivers)
          .map((node): [string, FolderTarget] => [node.id, output]),
      );
      const result = await controller.start({ folders });
      const finished = controller.getState();
      const failed = Object.values(finished.stats.nodes).reduce((sum, node) => sum + node.failed, 0);
      const written = result?.deliveries.reduce((sum, delivery) => sum + delivery.files.length, 0) ?? 0;
      await controller.clearFiles();
      const error = finished.error ?? (result ? undefined : "The run could not start.");
      return { written, failed, refused, ...(error ? { error } : {}) };
    },
    /** Stops a rule's runs and releases its workers. */
    dispose(ruleId: string) {
      controllers.get(ruleId)?.dispose();
      controllers.delete(ruleId);
    },
    disposeAll() {
      for (const controller of controllers.values()) controller.dispose();
      controllers.clear();
    },
  };
}
