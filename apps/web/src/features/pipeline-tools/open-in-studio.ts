import { draftStore } from "#/features/pipelines/draft";
import type { NamedPipeline } from "@hexlode/format";

/**
 * Makes a pipeline this tab's Studio draft, unsaved, so `/studio` opens it, with the tool and
 * custom nodes its link carried. Call it right before going to the Studio.
 */
export function openInStudio(named: NamedPipeline) {
  draftStore().write({ ...named, savedId: null, dirty: true });
}
