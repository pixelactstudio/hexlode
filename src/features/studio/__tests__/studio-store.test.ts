import { describe, expect, it } from 'vitest'

import { productRegistry } from '#/features/nodes/registry'
import { TEMPLATES } from '#/features/pipelines/templates'
import { createStudioStore } from '#/features/studio/studio-store'

function blank() {
  const store = createStudioStore(productRegistry)
  const template = TEMPLATES.find((candidate) => candidate.id === 'blank')
  if (!template) throw new Error('missing template')
  store.load({ name: 'Untitled pipeline', pipeline: template.pipeline })
  return store
}

const at = { x: 0, y: 0 }

describe('studio store', () => {
  it('adds nodes with default settings and allows only one Files node', () => {
    const store = blank()
    const id = store.addNode('resize', at)
    expect(store.getState().pipeline.nodes.find((node) => node.id === id)?.settings).toEqual({})
    expect(store.addNode('files', at)).toBeNull()
    expect(store.getState().pipeline.nodes.filter((node) => node.type === 'files')).toHaveLength(1)
  })

  it('connects compatible nodes, labels narrowing ones and refuses the rest', () => {
    const store = blank()
    const convert = store.addNode('convert', at) as string
    const optimize = store.addNode('optimize-png', at) as string
    expect(store.connect({ source: 'files', sourcePort: 'out', target: convert })).toEqual({
      status: 'ok',
    })
    expect(store.connect({ source: convert, sourcePort: 'out', target: optimize })).toMatchObject({
      status: 'refused',
      message: 'Optimize PNG needs PNG images. Add Convert to PNG before it.',
    })
    expect(store.connect({ source: 'files', sourcePort: 'out', target: optimize })).toMatchObject({
      status: 'narrows',
      label: 'PNG only',
    })
    expect(store.getState().pipeline.connections).toHaveLength(2)
    expect(store.getState().checks[store.getState().pipeline.connections[1].id]).toMatchObject({
      status: 'narrows',
    })
  })

  it('removes a node with its connections but never removes Files', () => {
    const store = blank()
    const resize = store.addNode('resize', at) as string
    store.connect({ source: 'files', sourcePort: 'out', target: resize })
    store.removeNodes(['files', resize])
    expect(store.getState().pipeline.nodes.map((node) => node.type)).toEqual(['files'])
    expect(store.getState().pipeline.connections).toEqual([])
  })

  it('undoes and redoes changes', () => {
    const store = blank()
    const resize = store.addNode('resize', at) as string
    store.updateSettings(resize, { mode: 'percent', percent: 25 })
    store.undo()
    expect(store.getState().pipeline.nodes.find((node) => node.id === resize)?.settings).toEqual({})
    store.undo()
    expect(store.getState().pipeline.nodes).toHaveLength(1)
    store.redo()
    store.redo()
    expect(store.getState().pipeline.nodes.find((node) => node.id === resize)?.settings).toEqual({
      mode: 'percent',
      percent: 25,
    })
    expect(store.getState().canRedo).toBe(false)
  })

  it('folds quick settings edits of one node into one undo step', () => {
    const store = blank()
    const resize = store.addNode('resize', at) as string
    store.updateSettings(resize, { percent: 10 })
    store.updateSettings(resize, { percent: 20 })
    store.updateSettings(resize, { percent: 30 })
    store.undo()
    expect(store.getState().pipeline.nodes.find((node) => node.id === resize)?.settings).toEqual({})
  })

  it('refreshes connection checks when settings change what a node produces', () => {
    const store = blank()
    const convert = store.addNode('convert', at) as string
    const optimize = store.addNode('optimize-png', at) as string
    store.updateSettings(convert, { format: 'png' })
    store.connect({ source: 'files', sourcePort: 'out', target: convert })
    store.connect({ source: convert, sourcePort: 'out', target: optimize })
    store.updateSettings(convert, { format: 'webp' })
    const connection = store.getState().pipeline.connections.find((c) => c.target === optimize)
    expect(store.getState().checks[connection?.id as string]).toMatchObject({ status: 'refused' })
  })

  it('marks the pipeline dirty until it is saved', () => {
    const store = blank()
    expect(store.getState().dirty).toBe(false)
    store.addNode('inspect', at)
    expect(store.getState().dirty).toBe(true)
    store.markSaved('id-1', 'Mine')
    expect(store.getState()).toMatchObject({ dirty: false, savedId: 'id-1', name: 'Mine' })
  })

  it('duplicates a node with its settings as one undo step, but never Files', () => {
    const store = blank()
    const resize = store.addNode('resize', { x: 100, y: 40 }) as string
    store.updateSettings(resize, { mode: 'percent', percent: 25 })
    const copy = store.duplicateNode(resize) as string
    const node = store.getState().pipeline.nodes.find((candidate) => candidate.id === copy)
    expect(node).toMatchObject({
      type: 'resize',
      settings: { mode: 'percent', percent: 25 },
      position: { x: 140, y: 80 },
    })
    expect(store.getState().selectedNodeId).toBe(copy)
    store.undo()
    expect(store.getState().pipeline.nodes.map((candidate) => candidate.id)).toEqual([
      'files',
      resize,
    ])
    expect(store.duplicateNode('files')).toBeNull()
  })

  it('adds a node connected after another as one undo step', () => {
    const store = blank()
    const output = store.addNodeAfter('output', 'files', { x: 300, y: 0 })
    expect(output).toMatchObject({ check: { status: 'ok' } })
    expect(store.getState().pipeline.connections).toEqual([
      { id: `files-out-${output?.id}`, source: 'files', sourcePort: 'out', target: output?.id },
    ])
    store.undo()
    expect(store.getState().pipeline.nodes.map((node) => node.type)).toEqual(['files'])
    expect(store.getState().pipeline.connections).toEqual([])
  })

  it('keeps a node added after another unconnected when the connection is refused', () => {
    const store = blank()
    const convert = store.addNode('convert', at) as string
    store.updateSettings(convert, { format: 'webp' })
    const optimize = store.addNodeAfter('optimize-png', convert, at)
    expect(optimize).toMatchObject({ check: { status: 'refused' } })
    expect(store.getState().pipeline.nodes.map((node) => node.type)).toContain('optimize-png')
    expect(store.getState().pipeline.connections).toEqual([])
  })

  it('disconnects every connection of a node', () => {
    const store = blank()
    const resize = store.addNode('resize', at) as string
    const output = store.addNode('output', at) as string
    store.connect({ source: 'files', sourcePort: 'out', target: resize })
    store.connect({ source: resize, sourcePort: 'out', target: output })
    store.disconnectNode(resize)
    expect(store.getState().pipeline.connections).toEqual([])
    store.undo()
    expect(store.getState().pipeline.connections).toHaveLength(2)
  })

  it('loads a pipeline as unsaved when asked, so a restored draft shows it has changes', () => {
    const store = blank()
    store.load({ name: 'Shop', pipeline: store.getState().pipeline }, 'saved-1', { dirty: true })
    expect(store.getState()).toMatchObject({ savedId: 'saved-1', dirty: true, canUndo: false })
  })

  it('adds a node after a Filter from its first output, or from the output asked for', () => {
    const store = blank()
    const filter = store.addNodeAfter('filter', 'files', at)?.id as string
    const first = store.addNodeAfter('resize', filter, at)
    expect(first).toMatchObject({ check: { status: 'ok' } })
    const other = store.addNodeAfter('output', filter, at, 'else')
    expect(other).toMatchObject({ check: { status: 'ok' } })
    expect(
      store.getState().pipeline.connections.filter((connection) => connection.source === filter),
    ).toEqual([
      {
        id: `${filter}-rule-1-${first?.id}`,
        source: filter,
        sourcePort: 'rule-1',
        target: first?.id,
      },
      { id: `${filter}-else-${other?.id}`, source: filter, sourcePort: 'else', target: other?.id },
    ])
  })

  it('removes nodes and connections together as one undo step', () => {
    const store = blank()
    const resize = store.addNodeAfter('resize', 'files', at)?.id as string
    const output = store.addNodeAfter('output', resize, at)?.id as string
    const [toResize] = store.getState().pipeline.connections
    store.removeElements({ nodes: [output], connections: [toResize.id] })
    expect(store.getState().pipeline.nodes.map((node) => node.id)).toEqual(['files', resize])
    expect(store.getState().pipeline.connections).toEqual([])
    store.undo()
    expect(store.getState().pipeline.nodes).toHaveLength(3)
    expect(store.getState().pipeline.connections).toHaveLength(2)
  })

  it('keeps a selection of several nodes, with the inspector on one of them', () => {
    const store = blank()
    const a = store.addNode('resize', at) as string
    const b = store.addNode('convert', at) as string
    expect(store.getState()).toMatchObject({ selectedNodeIds: [b], selectedNodeId: b })
    store.setSelection([a, b])
    expect(store.getState()).toMatchObject({ selectedNodeIds: [a, b], selectedNodeId: b })
    store.setSelection([a])
    expect(store.getState()).toMatchObject({ selectedNodeIds: [a], selectedNodeId: a })
    store.setSelection([a, b, 'missing'], a)
    expect(store.getState()).toMatchObject({ selectedNodeIds: [a, b], selectedNodeId: a })
    store.removeNodes([a])
    expect(store.getState()).toMatchObject({ selectedNodeIds: [b], selectedNodeId: b })
    store.select(null)
    expect(store.getState()).toMatchObject({ selectedNodeIds: [], selectedNodeId: null })
  })

  it('duplicates the selected nodes with the connections between them, as one undo step', () => {
    const store = blank()
    const resize = store.addNodeAfter('resize', 'files', { x: 0, y: 0 })?.id as string
    const output = store.addNodeAfter('output', resize, { x: 200, y: 0 })?.id as string
    const copies = store.duplicateNodes(['files', resize, output])
    expect(copies).toHaveLength(2)
    const { pipeline, selectedNodeIds } = store.getState()
    expect(selectedNodeIds).toEqual(copies)
    expect(pipeline.nodes.filter((node) => copies.includes(node.id))).toMatchObject([
      { type: 'resize', position: { x: 40, y: 40 } },
      { type: 'output', position: { x: 240, y: 40 } },
    ])
    expect(pipeline.connections.filter((c) => copies.includes(c.target))).toMatchObject([
      { source: copies[0], sourcePort: 'out', target: copies[1] },
    ])
    store.undo()
    expect(store.getState().pipeline.nodes).toHaveLength(3)
  })

  it('copies the selection as a pipeline file and pastes it with new ids as one undo step', () => {
    const store = blank()
    const resize = store.addNodeAfter('resize', 'files', { x: 0, y: 0 })?.id as string
    store.updateSettings(resize, { mode: 'percent', percent: 25 })
    const output = store.addNodeAfter('output', resize, { x: 200, y: 0 })?.id as string
    store.setSelection(['files', resize, output])
    const text = store.copySelection() as string
    const file = JSON.parse(text)
    expect(file).toMatchObject({ format: 'hexlode-pipeline', version: 1 })
    // Files is never copied, and only connections inside the selection travel with it.
    expect(file.pipeline.nodes.map((node: { id: string }) => node.id)).toEqual([resize, output])
    expect(file.pipeline.connections).toHaveLength(1)

    const pasted = store.paste(text)
    expect(pasted).toHaveLength(2)
    expect(pasted).not.toContain(resize)
    const { pipeline } = store.getState()
    expect(pipeline.nodes.filter((node) => pasted.includes(node.id))).toMatchObject([
      { type: 'resize', settings: { mode: 'percent', percent: 25 }, position: { x: 40, y: 40 } },
      { type: 'output', position: { x: 240, y: 40 } },
    ])
    expect(pipeline.connections.filter((c) => pasted.includes(c.source))).toEqual([
      {
        id: `${pasted[0]}-out-${pasted[1]}`,
        source: pasted[0],
        sourcePort: 'out',
        target: pasted[1],
      },
    ])
    expect(store.getState().selectedNodeIds).toEqual(pasted)
    // A second paste of the same nodes lands further along, not on top of the first.
    const again = store.paste(text)
    expect(store.getState().pipeline.nodes.find((node) => node.id === again[0])?.position).toEqual({
      x: 80,
      y: 80,
    })
    store.undo()
    store.undo()
    expect(store.getState().pipeline.nodes).toHaveLength(3)
  })

  it('pastes nothing from text that is not a pipeline file, and drops a pasted Files node', () => {
    const store = blank()
    expect(store.paste('hello')).toEqual([])
    expect(store.getState().canUndo).toBe(false)
    const text = JSON.stringify({
      format: 'hexlode-pipeline',
      version: 1,
      name: 'Clip',
      pipeline: {
        nodes: [
          { id: 'files', type: 'files', settings: {}, position: { x: 0, y: 0 } },
          { id: 'r', type: 'resize', settings: {}, position: { x: 200, y: 0 } },
        ],
        connections: [{ id: 'c', source: 'files', sourcePort: 'out', target: 'r' }],
      },
    })
    const pasted = store.paste(text)
    expect(pasted).toHaveLength(1)
    expect(store.getState().pipeline.nodes.filter((node) => node.type === 'files')).toHaveLength(1)
    expect(store.getState().pipeline.connections).toEqual([])
  })
})
