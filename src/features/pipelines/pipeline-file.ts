/**
 * The .hexlode pipeline file: versioned JSON. Every published version stays readable; import
 * migrates older versions one step at a time.
 */
import { topologicalOrder } from '#/features/engine/compatibility'
import type { NodeRegistry, Pipeline } from '#/features/engine/types'
import { PIPELINE_FILE_FORMAT, PIPELINE_FILE_VERSION } from '#/features/pipelines/constants'
import type { NamedPipeline } from '#/features/pipelines/types'
import { pipelineFileSchema } from '#/features/pipelines/validators'

/** Why a pipeline file or link was refused, for code that reacts to a kind of refusal. */
export type PipelineFileErrorCode =
  | 'not_pipeline_file'
  | 'newer_version'
  | 'too_old'
  | 'damaged'
  | 'unknown_nodes'
  | 'invalid_settings'
  | 'duplicate_node_ids'
  | 'duplicate_connection_ids'
  | 'several_files_nodes'
  | 'missing_node'
  | 'unknown_port'
  | 'loop'
  | 'link_empty'
  | 'link_damaged'
  | 'link_newer_version'

export class PipelineFileError extends Error {
  /** The message is for people; the code is for code. */
  constructor(
    message: string,
    readonly code: PipelineFileErrorCode,
  ) {
    super(message)
    this.name = 'PipelineFileError'
  }
}

type Migration = (file: Record<string, unknown>) => Record<string, unknown>

/** Upgrades a file from the version it is keyed by to the next version. */
export const MIGRATIONS: Record<number, Migration> = {}

/** The pipeline file as plain data, before it is written as text. */
export function pipelineFileData({ name, pipeline }: NamedPipeline) {
  return {
    format: PIPELINE_FILE_FORMAT,
    version: PIPELINE_FILE_VERSION,
    name,
    pipeline: {
      nodes: pipeline.nodes.map(({ id, type, settings, position }) => ({
        id,
        type,
        settings,
        position,
      })),
      connections: pipeline.connections.map(({ id, source, sourcePort, target }) => ({
        id,
        source,
        sourcePort,
        target,
      })),
    },
  }
}

export function exportPipelineFile(named: NamedPipeline) {
  return `${JSON.stringify(pipelineFileData(named), null, 2)}\n`
}

/** Checks a pipeline against the registry: node types, their settings and the connections. */
export function validatePipeline(pipeline: Pipeline, registry: NodeRegistry) {
  const missing = [...new Set(pipeline.nodes.map((node) => node.type))].filter(
    (type) => !registry.get(type),
  )
  if (missing.length > 0) {
    throw new PipelineFileError(
      `This pipeline uses nodes this version of Hexlode does not have: ${missing.join(', ')}.`,
      'unknown_nodes',
    )
  }
  /** The output ports of each node, from its settings. */
  const ports = new Map<string, Set<string>>()
  for (const node of pipeline.nodes) {
    const definition = registry.get(node.type)
    if (!definition) continue
    try {
      const settings = definition.parseSettings(node.settings)
      ports.set(node.id, new Set(definition.ports(settings).map((port) => port.id)))
    } catch {
      throw new PipelineFileError(
        `The settings of ${definition.label} are not valid.`,
        'invalid_settings',
      )
    }
  }
  if (pipeline.nodes.filter((node) => registry.get(node.type)?.hasInput === false).length > 1) {
    throw new PipelineFileError('A pipeline can have only one Files node.', 'several_files_nodes')
  }
  const ids = new Set(pipeline.nodes.map((node) => node.id))
  if (ids.size !== pipeline.nodes.length) {
    throw new PipelineFileError('Two nodes share the same id.', 'duplicate_node_ids')
  }
  if (new Set(pipeline.connections.map((c) => c.id)).size !== pipeline.connections.length) {
    throw new PipelineFileError('Two connections share the same id.', 'duplicate_connection_ids')
  }
  for (const connection of pipeline.connections) {
    if (!ids.has(connection.source) || !ids.has(connection.target)) {
      throw new PipelineFileError(
        'A connection points to a node that does not exist.',
        'missing_node',
      )
    }
    if (!ports.get(connection.source)?.has(connection.sourcePort)) {
      const source = pipeline.nodes.find((node) => node.id === connection.source)
      const label = (source && registry.get(source.type)?.label) ?? 'a node'
      throw new PipelineFileError(
        `A connection leaves ${label} from an output it does not have.`,
        'unknown_port',
      )
    }
  }
  try {
    topologicalOrder(pipeline)
  } catch {
    throw new PipelineFileError('The pipeline contains a loop.', 'loop')
  }
}

export function importPipelineFile(
  text: string,
  registry: NodeRegistry,
  migrations: Record<number, Migration> = MIGRATIONS,
): NamedPipeline {
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(text)
  } catch {
    throw new PipelineFileError('This is not a .hexlode file.', 'not_pipeline_file')
  }
  if (!raw || typeof raw !== 'object' || raw.format !== PIPELINE_FILE_FORMAT) {
    throw new PipelineFileError('This is not a .hexlode file.', 'not_pipeline_file')
  }
  let version = Number(raw.version)
  if (!Number.isInteger(version)) {
    throw new PipelineFileError('This is not a .hexlode file.', 'not_pipeline_file')
  }
  if (version > PIPELINE_FILE_VERSION) {
    throw new PipelineFileError(
      'This file was made by a newer version of Hexlode.',
      'newer_version',
    )
  }
  while (version < PIPELINE_FILE_VERSION) {
    const migrate = migrations[version]
    if (!migrate) throw new PipelineFileError('This .hexlode file is too old to open.', 'too_old')
    raw = migrate(raw)
    version = Number(raw.version)
  }
  const parsed = pipelineFileSchema.safeParse(raw)
  if (!parsed.success) throw new PipelineFileError('This .hexlode file is damaged.', 'damaged')
  const { name, pipeline } = parsed.data
  validatePipeline(pipeline, registry)
  return { name, pipeline }
}

export function pipelineFileName(name: string) {
  const safe = name
    .replaceAll(/[^\p{L}\p{N}_ -]/gu, '')
    .trim()
    .replaceAll(/\s+/g, '-')
  return `${safe || 'pipeline'}.hexlode`
}
