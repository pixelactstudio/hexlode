import { describe, expect, it } from 'vite-plus/test'
import { ENGINE_BUILD, nodeKey } from '#/engine/keys'


describe('step cache keys', () => {
  it('change with the build, so an update never returns results of older code', () => {
    const settings = { width: 100 }
    expect(nodeKey('resize', 1, settings, 'hexlode@1.0.0')).toBe(
      nodeKey('resize', 1, settings, 'hexlode@1.0.0'),
    )
    expect(nodeKey('resize', 1, settings, 'hexlode@1.0.0')).not.toBe(
      nodeKey('resize', 1, settings, 'hexlode@1.0.1'),
    )
    expect(nodeKey('resize', 1, settings)).toBe(nodeKey('resize', 1, settings, ENGINE_BUILD))
  })
})
