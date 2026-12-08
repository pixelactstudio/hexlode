import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'

import { engineBuildId } from '#/features/engine/build-plugin'
import { ENGINE_BUILD, nodeKey } from '#/features/engine/keys'

const installedVersion = (name: string) =>
  JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version as string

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

  it('name the app version and the codec versions of this build', () => {
    const app = JSON.parse(readFileSync('package.json', 'utf8')).version as string
    const build = engineBuildId()
    expect(build).toContain(`hexlode@${app}`)
    expect(build).toContain(`@jsquash/avif@${installedVersion('@jsquash/avif')}`)
    expect(build).toContain(`@jsquash/jpeg@${installedVersion('@jsquash/jpeg')}`)
    expect(build).toContain(`libheif-js@${installedVersion('libheif-js')}`)
    expect(ENGINE_BUILD).toBe(build)
  })
})
