import { type HubPipelineFile, HubPipelineFileSchema } from '@hexlode/api-contract/client'

import type { NodeRegistry } from '@hexlode/core/engine'
import { importPipelineFile, type NamedPipeline, pipelineFileData } from '@hexlode/format'

/** The pipeline cannot go to the Hub: it is larger than the Hub accepts. */
export class HubPipelineFileError extends Error {
  constructor() {
    super(
      'This pipeline cannot be published: it is larger than the Hub accepts. A watermark logo is the usual cause.',
    )
    this.name = 'HubPipelineFileError'
  }
}

/*
 * The Hub stores the `.hexlode` file as the app writes it, tool and custom nodes included. These two
 * functions are the app's way in and out of it.
 */

/** The pipeline's file, as the Hub takes it. Throws HubPipelineFileError when it is too large. */
export function toHubPipelineFile(named: NamedPipeline): HubPipelineFile {
  const parsed = HubPipelineFileSchema.safeParse(pipelineFileData(named))
  if (!parsed.success) throw new HubPipelineFileError()
  return parsed.data
}

/**
 * A Hub pipeline as the app's own pipeline, checked against the registry like an imported file.
 * Throws the same PipelineFileError an import would.
 */
export function fromHubPipelineFile(file: HubPipelineFile, registry: NodeRegistry): NamedPipeline {
  return importPipelineFile(JSON.stringify(file), registry)
}
