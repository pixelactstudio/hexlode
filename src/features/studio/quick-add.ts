/**
 * The node types the quick add popover offers, ranked by what the source output can feed and by
 * how well they match what was typed. Plain TypeScript.
 */
import type { ConnectionCheck } from '#/features/engine/compatibility'
import type { AnyNodeDefinition } from '#/features/engine/types'

export interface NodeChoice {
  type: string
  label: string
  description: string
  category: AnyNodeDefinition['category']
  /** What a connection from the source output to this node would be, when there is a source. */
  check?: ConnectionCheck
}

const STATUS_RANK = { ok: 0, narrows: 1, refused: 2 } as const

/** How well a node matches the query: 0 is no match, higher is better. */
function score(definition: AnyNodeDefinition, query: string) {
  if (!query) return 1
  const label = definition.label.toLowerCase()
  if (label === query) return 5
  if (label.startsWith(query)) return 4
  if (label.split(/[\s-]+/).some((word) => word.startsWith(query))) return 3
  if (label.includes(query) || definition.type.includes(query)) return 2
  return definition.description.toLowerCase().includes(query) ? 1 : 0
}

/**
 * The node types to offer, best first. With `checks` (from the store's `checksAfter`) only node
 * types that can take an input are offered: those that fit, then those that narrow the stream,
 * then refused ones, which the popover shows greyed with the reason.
 */
export function nodeChoices(
  definitions: readonly AnyNodeDefinition[],
  {
    query,
    hasFiles,
    checks,
  }: { query: string; hasFiles: boolean; checks?: Record<string, ConnectionCheck> },
): NodeChoice[] {
  const wanted = query.trim().toLowerCase()
  return definitions
    .map((definition, order) => ({ definition, order, score: score(definition, wanted) }))
    .filter(({ definition, score: matched }) => {
      if (matched === 0) return false
      if (definition.hasInput === false) return !checks && !hasFiles
      return !checks || checks[definition.type] !== undefined
    })
    .map((entry) => ({ ...entry, check: checks?.[entry.definition.type] }))
    .sort(
      (a, b) =>
        (a.check ? STATUS_RANK[a.check.status] : 0) - (b.check ? STATUS_RANK[b.check.status] : 0) ||
        b.score - a.score ||
        a.order - b.order,
    )
    .map(({ definition, check }) => ({
      type: definition.type,
      label: definition.label,
      description: definition.description,
      category: definition.category,
      check,
    }))
}
