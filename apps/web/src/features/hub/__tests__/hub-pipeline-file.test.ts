import { describe, expect, it } from 'vite-plus/test'

import { PIPELINE_FILE_MAX_BYTES } from '@hexlode/api-contract/client'

import { fromHubPipelineFile, HubPipelineFileError, toHubPipelineFile } from '#/features/hub/hub-pipeline-file'
import { productRegistry } from '@hexlode/core/nodes'

import { webReadyPhotos } from './fixtures'

const named = webReadyPhotos()

describe('the Hub pipeline file', () => {
  it('puts the nodes and connections at the top level, as the Hub stores them', () => {
    const file = toHubPipelineFile(named)
    expect(file).toMatchObject({ format: 'hexlode-pipeline', name: 'Web-ready photos' })
    expect(file).not.toHaveProperty('pipeline')
    expect(file.nodes.map((node) => node.type)).toEqual([
      'files',
      'rotate',
      'resize',
      'strip-metadata',
      'convert',
      'output',
    ])
    expect(file.connections).toHaveLength(5)
  })

  it('reads a Hub file back as the same pipeline', () => {
    const back = fromHubPipelineFile(toHubPipelineFile(named), productRegistry)
    expect(back.name).toBe(named.name)
    expect(back.pipeline.connections).toEqual(named.pipeline.connections)
    expect(back.pipeline.nodes.map(({ id, type, settings }) => ({ id, type, settings }))).toEqual(
      named.pipeline.nodes.map(({ id, type, settings }) => ({ id, type, settings })),
    )
  })

  it('keeps the tool and the custom nodes the pipeline needs', () => {
    const resize = named.pipeline.nodes.find((node) => node.type === 'resize')
    if (!resize) throw new Error('The fixture has no Resize node')
    const tool = { title: 'Web-ready photos', pinned: [{ node: resize.id, setting: 'width', label: 'Width' }] }
    const requires = { customNodes: [{ id: 'ada/halftone', sha256: 'a'.repeat(64) }] }

    const file = toHubPipelineFile({ ...named, tool, requires })

    expect(file.tool).toEqual(tool)
    expect(file.requires).toEqual(requires)
    const back = fromHubPipelineFile(toHubPipelineFile({ ...named, tool }), productRegistry)
    expect(back.tool).toEqual(tool)
  })

  it('refuses a pipeline larger than the Hub accepts', () => {
    const heavy = {
      name: 'Heavy',
      pipeline: {
        ...named.pipeline,
        nodes: named.pipeline.nodes.map((node, index) =>
          index === 0 ? { ...node, settings: { logo: 'x'.repeat(PIPELINE_FILE_MAX_BYTES) } } : node,
        ),
      },
    }
    expect(() => toHubPipelineFile(heavy)).toThrow(HubPipelineFileError)
  })
})
