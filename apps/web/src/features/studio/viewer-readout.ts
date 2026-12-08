/**
 * What the Viewer says about the selected node's output on the sample: format, dimensions and
 * size, with the size change against what the node received.
 */
import { FORMAT_LABELS } from '#/features/engine/item-types'
import type { ItemFormat, Pipeline } from '#/features/engine/types'
import type { NodePreview } from '#/features/previews/protocol'
import { formatBytes, formatChange } from '#/lib/format'

type PreviewFacts = Pick<NodePreview, 'status' | 'format' | 'width' | 'height' | 'size' | 'text'>

export interface Readout {
  format: string | null
  dimensions: string | null
  /** "−62% · 184.0 KB", or the size alone when the input size is not known. */
  size: string
  change: 'smaller' | 'larger' | 'same' | null
}

export function readout(preview: PreviewFacts, inputSize: number | undefined): Readout {
  const format = preview.format
    ? (FORMAT_LABELS[preview.format as ItemFormat] ?? preview.format)
    : null
  const dimensions = preview.width && preview.height ? `${preview.width} × ${preview.height}` : null
  if (preview.size === undefined) {
    return { format, dimensions, size: 'Size set at Output', change: null }
  }
  if (!inputSize) return { format, dimensions, size: formatBytes(preview.size), change: null }
  return {
    format,
    dimensions,
    size: `${formatChange(inputSize, preview.size)} · ${formatBytes(preview.size)}`,
    change: preview.size < inputSize ? 'smaller' : preview.size > inputSize ? 'larger' : 'same',
  }
}

/** The node that feeds `nodeId`, following the pipeline back past nodes without a known size. */
export function inputPreview<T extends { size?: number }>(
  pipeline: Pick<Pipeline, 'connections'>,
  previews: Record<string, T | undefined>,
  nodeId: string,
): T | undefined {
  const seen = new Set([nodeId])
  let current = nodeId
  for (;;) {
    const source = pipeline.connections.find((connection) => connection.target === current)?.source
    if (!source || seen.has(source)) return undefined
    const preview = previews[source]
    if (preview?.size !== undefined) return preview
    seen.add(source)
    current = source
  }
}

/** The node the selected node receives from, whatever its size. */
export function sourceOf(pipeline: Pick<Pipeline, 'connections'>, nodeId: string) {
  return pipeline.connections.find((connection) => connection.target === nodeId)?.source
}

/** How the Viewer shows a node's output: as an image, as text, or as facts about a document. */
export function viewKind(preview: PreviewFacts): 'image' | 'text' | 'document' | 'none' {
  if (preview.status === 'skipped' || preview.status === 'failed') return 'none'
  if (preview.width && preview.height) return 'image'
  if (preview.text !== undefined) return 'text'
  return preview.format ? 'document' : 'none'
}
