import { type PipelineFile, PipelineFileSchema } from '@hexlode/api-contract/client'

import type { NodeRegistry } from '#/features/engine/types'
import { importPipelineFile, pipelineFileData } from '#/features/pipelines/pipeline-file'
import type { NamedPipeline } from '#/features/pipelines/types'

/** The pipeline cannot go to the Hub: it is too large, or has more nodes than the Hub keeps. */
export class HubPipelineFileError extends Error {
  constructor() {
    super(
      'This pipeline cannot be published: it is larger than the Hub accepts. A watermark logo is the usual cause.',
    )
    this.name = 'HubPipelineFileError'
  }
}

/*
 * The Hub's API stores a pipeline file with the nodes and connections at the top level, while the
 * `.hexlode` file the app writes keeps them under `pipeline`. These two functions are the only
 * place that knows both shapes.
 */

/** The pipeline file as the Hub accepts it. Throws HubPipelineFileError when the Hub would refuse it. */
export function toHubPipelineFile(named: NamedPipeline): PipelineFile {
  const { format, version, name, pipeline } = pipelineFileData(named)
  const parsed = PipelineFileSchema.safeParse({
    format,
    version,
    name,
    nodes: pipeline.nodes,
    connections: pipeline.connections,
  })
  if (!parsed.success) throw new HubPipelineFileError()
  return parsed.data
}

/**
 * A Hub pipeline as the app's own pipeline, checked against the registry like an imported file.
 * Throws the same PipelineFileError an import would.
 */
export function fromHubPipelineFile(file: PipelineFile, registry: NodeRegistry): NamedPipeline {
  const text = JSON.stringify({
    format: file.format,
    version: file.version,
    name: file.name,
    pipeline: { nodes: file.nodes, connections: file.connections },
  })
  return importPipelineFile(text, registry)
}
