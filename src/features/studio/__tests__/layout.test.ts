import { describe, expect, it } from 'vitest'

import type { Connection, Pipeline, PipelineNode } from '#/features/engine/types'
import { TEMPLATES } from '#/features/pipelines/templates'
import { type LayoutSize, layoutPipeline } from '#/features/studio/layout'

const WIDTH = 224

function node(id: string, x = 0, y = 0): PipelineNode {
  return { id, type: id.replace(/-\d+$/, ''), settings: {}, position: { x, y } }
}

function link(source: string, target: string, sourcePort = 'out'): Connection {
  return { id: `${source}-${sourcePort}-${target}`, source, sourcePort, target }
}

function boxes(
  pipeline: Pipeline,
  positions: Record<string, { x: number; y: number }>,
  sizes: Record<string, LayoutSize>,
) {
  return pipeline.nodes.map((candidate) => {
    const { x, y } = positions[candidate.id]
    const size = sizes[candidate.id] ?? { width: WIDTH, height: 80 }
    return { id: candidate.id, x, y, right: x + size.width, bottom: y + size.height }
  })
}

const branching: Pipeline = {
  nodes: [
    node('files'),
    node('output-1', 900, 0),
    node('resize', 400, 500),
    node('convert-1', 10, 10),
    node('convert-2', 20, 20),
    node('output-2', 30, 30),
    node('rename', 700, 300),
  ],
  connections: [
    link('files', 'resize'),
    link('resize', 'convert-1'),
    link('resize', 'convert-2'),
    link('convert-1', 'output-1'),
    link('convert-2', 'output-2'),
    // A shortcut from Files straight to the end: Rename still goes after its longest path.
    link('files', 'rename'),
    link('output-1', 'rename'),
  ],
}

const sizes: Record<string, LayoutSize> = {
  files: { width: WIDTH, height: 70 },
  resize: { width: WIDTH, height: 210 },
  'convert-1': { width: WIDTH, height: 140 },
}

describe('pipeline layout', () => {
  it('puts every node in a column after the nodes that feed it, by its longest path', () => {
    const positions = layoutPipeline(branching, { sizes })
    for (const connection of branching.connections) {
      expect(positions[connection.target].x).toBeGreaterThan(positions[connection.source].x)
    }
    const column = (id: string) => positions[id].x
    expect(column('convert-1')).toBe(column('convert-2'))
    expect(column('rename')).toBeGreaterThan(column('output-1'))
    // Columns sit a node width plus a gap apart.
    expect(column('resize') - column('files')).toBeGreaterThanOrEqual(WIDTH + 40)
  })

  it('never overlaps two nodes, using their measured heights', () => {
    const positions = layoutPipeline(branching, { sizes })
    const placed = boxes(branching, positions, sizes)
    for (const a of placed) {
      for (const b of placed) {
        if (a.id >= b.id) continue
        const overlaps = a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom
        expect(overlaps, `${a.id} overlaps ${b.id}`).toBe(false)
      }
    }
  })

  it('gives the same places whatever order the nodes are listed in', () => {
    const first = layoutPipeline(branching, { sizes })
    const reversed = layoutPipeline(
      { nodes: [...branching.nodes].reverse(), connections: [...branching.connections].reverse() },
      { sizes },
    )
    expect(reversed).toEqual(first)
    expect(layoutPipeline(branching, { sizes })).toEqual(first)
  })

  it('orders each column to undo crossings', () => {
    // A above B, but A feeds the lower of two outputs: the outputs swap.
    const pipeline: Pipeline = {
      nodes: [
        node('files'),
        node('a', 300, 0),
        node('b', 300, 200),
        node('low', 600, 400),
        node('high', 600, 0),
      ],
      connections: [link('files', 'a'), link('files', 'b'), link('a', 'low'), link('b', 'high')],
    }
    const positions = layoutPipeline(pipeline)
    expect(positions.a.y).toBeLessThan(positions.b.y)
    expect(positions.low.y).toBeLessThan(positions.high.y)
  })

  it('keeps the outputs of a node with several in the order of its ports', () => {
    const pipeline: Pipeline = {
      nodes: [node('files'), node('filter', 300, 0), node('first', 600, 300), node('rest', 600, 0)],
      connections: [
        link('files', 'filter'),
        link('filter', 'rest', 'else'),
        link('filter', 'first', 'rule-1'),
      ],
    }
    const positions = layoutPipeline(pipeline, { ports: { filter: ['rule-1', 'else'] } })
    expect(positions.first.y).toBeLessThan(positions.rest.y)
  })

  it('lines up a chain on one row and keeps the pipeline where it was', () => {
    const pipeline: Pipeline = {
      nodes: [node('files', 100, 60), node('resize', 140, 400), node('output', 0, 200)],
      connections: [link('files', 'resize'), link('resize', 'output')],
    }
    const positions = layoutPipeline(pipeline)
    expect(new Set(Object.values(positions).map((position) => position.y)).size).toBe(1)
    expect(positions.files).toEqual({ x: 0, y: 60 })
  })

  it('places every node of every template on the grid', () => {
    for (const template of TEMPLATES) {
      const positions = layoutPipeline(template.pipeline)
      expect(Object.keys(positions).sort()).toEqual(
        template.pipeline.nodes.map((candidate) => candidate.id).sort(),
      )
      for (const { x, y } of Object.values(positions)) {
        expect(x % 20).toBe(0)
        expect(y % 20).toBe(0)
      }
    }
  })
})
