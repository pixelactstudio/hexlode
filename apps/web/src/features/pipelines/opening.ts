/** What the Studio shows when it arrives at an address. */
import { validatePipeline } from "@hexlode/format";
import type { DraftStore, RecoverableDraft, StudioDraft } from "#/features/pipelines/draft";
import type { PipelineStore } from "#/features/pipelines/storage";
import { NEW_PIPELINE } from "#/features/pipelines/templates";

interface Opening {
  /** What to put on the canvas, or null to leave what is there. */
  load: (StudioDraft & { dirty: boolean }) | null;
  /** Whether to offer the templates over the canvas. */
  offerTemplates: boolean;
  /** Unsaved changes from another tab, offered with the templates. */
  recovery: RecoverableDraft | null;
}

/** Whether the Studio can open a pipeline: every node in it is known and its connections fit. */
function usable(pipeline: Parameters<typeof validatePipeline>[0]) {
  try {
    validatePipeline(pipeline);
    return true;
  } catch {
    return false;
  }
}

/** The saved pipeline or this tab's draft at the address, if there is one. */
function found(savedPipelineId: string | undefined, drafts: DraftStore, pipelines: PipelineStore) {
  const draft = drafts.read();
  const saved = savedPipelineId ? pipelines.get(savedPipelineId) : undefined;
  if (saved) {
    if (draft?.savedId === saved.id && usable(draft.pipeline)) {
      const changed = JSON.stringify(draft.pipeline) !== JSON.stringify(saved.pipeline);
      return { ...draft, savedId: saved.id, dirty: changed || draft.name !== saved.name };
    }
    const { name, pipeline, tool, updatedAt } = saved;
    return { name, pipeline, ...(tool ? { tool } : {}), savedId: saved.id, savedAt: updatedAt, dirty: false };
  }
  if (!savedPipelineId && draft && draft.savedId === null && usable(draft.pipeline)) {
    return { ...draft, dirty: draft.dirty ?? true };
  }
  return null;
}

/**
 * The pipeline at the address, or else Files and Output. `hasPipeline`: the Studio already shows
 * one, which is kept, with the templates over it. A new Studio offers the templates only for
 * unsaved changes from another tab, or an address whose saved pipeline is gone.
 */
export function openingAt(
  savedPipelineId: string | undefined,
  { drafts, pipelines, hasPipeline }: { drafts: DraftStore; pipelines: PipelineStore; hasPipeline: boolean },
): Opening {
  const load = found(savedPipelineId, drafts, pipelines);
  if (load) return { load, offerTemplates: false, recovery: null };
  const recovery = drafts.recoverable();
  return {
    load: hasPipeline ? null : { ...NEW_PIPELINE, savedId: null, dirty: false },
    offerTemplates: hasPipeline || savedPipelineId !== undefined || recovery !== null,
    recovery,
  };
}
