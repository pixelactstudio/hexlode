import { type PipelineFile, PipelineFileSchema } from '@hexlode/api-contract/client'

import type { NodeRegistry } from '@hexlode/core/engine'
import { importPipelineFile, type NamedPipeline, pipelineFileData } from '@hexlode/format'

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

/** The pipeline file as the Hub accepts it, with its tool and custom nodes. Throws HubPipelineFileError when the Hub would refuse it. */
export function toHubPipelineFile(named: NamedPipeline): PipelineFile {
  const { format, version, name, pipeline, tool, requires } = pipelineFileData(named)
  const parsed = PipelineFileSchema.safeParse({
    format,
    version,
    name,
    nodes: pipeline.nodes,
    connections: pipeline.connections,
    ...(tool === undefined ? {} : { tool }),
    ...(requires === undefined ? {} : { requires }),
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
    ...(file.tool === undefined ? {} : { tool: file.tool }),
    ...(file.requires === undefined ? {} : { requires: file.requires }),
  })
  return importPipelineFile(text, registry)
}
