/** Compares pipelines by what they do, apart from how they are laid out on the canvas. */
import type { Pipeline } from '#/features/engine/types'

const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/**
 * Whether two pipelines have the same nodes, settings and connections. Node positions are
 * ignored, so dragging a node leaves the graph the same.
 */
export function sameGraph(a: Pipeline, b: Pipeline) {
  if (a === b) return true
  if (a.nodes.length !== b.nodes.length) return false
  if (a.connections.length !== b.connections.length) return false
  for (let index = 0; index < a.nodes.length; index += 1) {
    const x = a.nodes[index]
    const y = b.nodes[index]
    if (x.id !== y.id || x.type !== y.type || !sameValue(x.settings, y.settings)) return false
  }
  if (a.connections === b.connections) return true
  return a.connections.every((x, index) => {
    const y = b.connections[index]
    return (
      x.id === y.id &&
      x.source === y.source &&
      x.sourcePort === y.sourcePort &&
      x.target === y.target
    )
  })
}
