import { describe, expect, it } from 'vite-plus/test'

import { productRegistry } from '#/features/nodes/registry'
import { createStableList, nodeFacts } from '#/features/studio/node-view'

describe('node facts', () => {
  it('works out ports and summary once per settings object', () => {
    const settings = { mode: 'percent', percent: 50 }
    const node = { id: 'r', type: 'resize', settings, position: { x: 0, y: 0 } }
    const first = nodeFacts(productRegistry, node)
    expect(first).toEqual({
      ports: [{ id: 'out', label: expect.any(String) }],
      summary: expect.any(String),
    })
    // Moving the node keeps its settings object, so nothing is worked out again.
    expect(nodeFacts(productRegistry, { ...node, position: { x: 9, y: 9 } })).toBe(first)
    const changed = nodeFacts(productRegistry, { ...node, settings: { ...settings, percent: 25 } })
    expect(changed).not.toBe(first)
    expect(changed.summary).not.toBe(first.summary)
  })

  it('gives a Filter one output per rule, plus everything else', () => {
    const node = { id: 'f', type: 'filter', settings: {}, position: { x: 0, y: 0 } }
    expect(nodeFacts(productRegistry, node).ports.map((port) => port.id)).toEqual([
      'rule-1',
      'else',
    ])
  })

  it('falls back to one output and no summary for settings that are not valid', () => {
    const node = { id: 'r', type: 'resize', settings: { percent: -4 }, position: { x: 0, y: 0 } }
    expect(nodeFacts(productRegistry, node)).toEqual({
      ports: [{ id: 'out', label: 'Output' }],
      summary: '',
    })
  })
})

describe('stable list', () => {
  it('keeps the object of every item that did not change', () => {
    const stable = createStableList<{ id: string; position: { x: number }; data: object }>()
    const stats = { processed: 1 }
    const [a, b] = stable([
      { id: 'a', position: { x: 0 }, data: { stats, label: 'A' } },
      { id: 'b', position: { x: 0 }, data: { stats, label: 'B' } },
    ])
    const [a2, b2] = stable([
      { id: 'a', position: { x: 0 }, data: { stats, label: 'A' } },
      { id: 'b', position: { x: 5 }, data: { stats, label: 'B' } },
    ])
    expect(a2).toBe(a)
    expect(b2).not.toBe(b)
    expect(b2.position.x).toBe(5)
    // Nested values beyond the data are compared by reference, such as a node's run stats.
    const [a3] = stable([
      { id: 'a', position: { x: 0 }, data: { stats: { processed: 1 }, label: 'A' } },
    ])
    expect(a3).not.toBe(a)
  })
})
