import type { HubPipelineFile, PipelineFile } from "@hexlode/api-contract/hub/pipeline-file";
import { HubPipelineFileSchema } from "@hexlode/api-contract/hub/pipeline-file";
import { inArray } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";
import { hubNode } from "@hexlode/database/schema";
import { importPipelineFile, PipelineFileError, pipelineFileData } from "@hexlode/format";

import { AppError } from "../../lib/errors";

/** A pipeline file the format refused. `details.reason` is the format's code for why. */
class InvalidPipelineError extends AppError {
  constructor(error: PipelineFileError) {
    super(400, "INVALID_PIPELINE", error.message, { reason: error.code });
  }
}

class UnknownCustomNodeError extends AppError {
  constructor() {
    super(400, "UNKNOWN_CUSTOM_NODE", "The pipeline needs a custom node that is not published to the Hub");
  }
}

/**
 * The file as the Hub stores it: migrated to the current version and checked by the same parser the
 * app and the CLI use (node types, settings, connections, loops, tool pins and listed custom nodes),
 * then written back out by the format, so it holds nothing the format does not know.
 */
function checkPipelineFile(file: PipelineFile): HubPipelineFile {
  try {
    return HubPipelineFileSchema.parse(pipelineFileData(importPipelineFile(JSON.stringify(file))));
  } catch (error) {
    if (error instanceof PipelineFileError) throw new InvalidPipelineError(error);
    throw error;
  }
}

/** Every custom node the file lists must be published to the Hub, archived or not. */
async function requirePublishedCustomNodes(database: Database, file: HubPipelineFile): Promise<void> {
  const wanted = [...new Set(file.requires?.customNodes.map((node) => node.sha256) ?? [])];
  if (wanted.length === 0) return;
  const found = await database
    .select({ sha256: hubNode.sha256 })
    .from(hubNode)
    .where(inArray(hubNode.sha256, wanted));
  if (found.length !== wanted.length) throw new UnknownCustomNodeError();
}

/** The file a write stores: checked, migrated, and with every custom node it needs in the Hub. */
export async function storablePipelineFile(database: Database, file: PipelineFile): Promise<HubPipelineFile> {
  const checked = checkPipelineFile(file);
  await requirePublishedCustomNodes(database, checked);
  return checked;
}
