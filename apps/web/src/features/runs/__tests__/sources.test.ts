import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vite-plus/test'

import { ALL_IMAGE_TYPES, typesOf } from '#/features/engine/item-types'
import { HEADER_READ_BYTES } from '#/features/image-input/constants'
import { prepareSources } from '#/features/runs/sources'

function file(name: string, as = name) {
  const bytes = readFileSync(new URL(`../../images/__tests__/fixtures/${name}`, import.meta.url))
  return { file: new File([bytes], as, { lastModified: 5 }), relativePath: as }
}

describe('prepareSources', () => {
  it('reads format, dimensions and orientation, and keys files by identity', async () => {
    const { sources, refused } = await prepareSources(
      [file('photo.jpg'), file('oriented.jpg', 'trip/oriented.jpg')],
      ALL_IMAGE_TYPES,
    )
    expect(refused).toEqual([])
    expect(
      sources.map(({ index, meta }) => [
        index,
        meta.name,
        meta.format,
        meta.width,
        meta.orientation,
      ]),
    ).toEqual([
      [0, 'photo.jpg', 'jpeg', 48, 1],
      [1, 'trip/oriented.jpg', 'jpeg', 48, 6],
    ])
    const again = await prepareSources([file('photo.jpg')], ALL_IMAGE_TYPES)
    expect(again.sources[0].key).toBe(sources[0].key)
  })

  it('reads HEIC photos at the size they show, already upright', async () => {
    const { sources, refused } = await prepareSources(
      [file('oriented.heic', 'IMG_0001.HEIC'), file('grid.heic')],
      ALL_IMAGE_TYPES,
    )
    expect(refused).toEqual([])
    expect(
      sources.map(({ meta }) => [
        meta.name,
        meta.format,
        meta.width,
        meta.height,
        meta.orientation,
      ]),
    ).toEqual([
      ['IMG_0001.HEIC', 'heic', 32, 48, 1],
      ['grid.heic', 'heic', 64, 96, 1],
    ])
  })

  it('refuses files no branch accepts and says what the pipeline accepts', async () => {
    const { sources, refused } = await prepareSources(
      [file('photo.jpg'), file('photo.png')],
      typesOf('image', ['jpeg', 'webp']),
    )
    expect(sources.map(({ meta }) => meta.name)).toEqual(['photo.jpg'])
    expect(refused).toEqual([
      {
        name: 'photo.png',
        code: 'not_accepted',
        reason: 'No branch takes PNG images. This pipeline accepts JPEG or WebP images.',
      },
    ])
  })

  it('refuses files that are not supported images', async () => {
    const text = { file: new File(['hello'], 'notes.txt'), relativePath: 'notes.txt' }
    const { refused } = await prepareSources([text], ALL_IMAGE_TYPES)
    expect(refused).toEqual([
      {
        name: 'notes.txt',
        code: 'unsupported_format',
        reason: 'Choose a JPEG, PNG, WebP, AVIF, JPEG XL, QOI or HEIC image.',
      },
    ])
  })

  it('refuses a large file that is no image without reading all of it', async () => {
    const video = new File([new Uint8Array(HEADER_READ_BYTES * 4)], 'clip.mp4', {
      type: 'video/mp4',
    })
    const readWhole = vi.fn(() => Promise.resolve(new ArrayBuffer(0)))
    Object.defineProperty(video, 'arrayBuffer', { value: readWhole })
    const { sources, refused } = await prepareSources(
      [{ file: video, relativePath: 'clip.mp4' }],
      ALL_IMAGE_TYPES,
    )
    expect(sources).toEqual([])
    expect(refused).toEqual([expect.objectContaining({ code: 'unsupported_format' })])
    expect(readWhole).not.toHaveBeenCalled()
  })

  it('reads a JPEG whose frame header lies past the first part it reads', async () => {
    // Large APP15 segments, such as a big embedded preview, push the frame header back.
    const padding: number[] = []
    for (let total = 0; total <= HEADER_READ_BYTES; total += 0x10001) {
      padding.push(0xff, 0xef, 0xff, 0xff, ...new Array(0xfffd).fill(0))
    }
    const bytes = Uint8Array.from([
      0xff,
      0xd8,
      ...padding,
      ...[0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x30, 0x00, 0x40, 0x03],
      ...[0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xd9],
    ])
    expect(bytes.length).toBeGreaterThan(HEADER_READ_BYTES)
    const photo = new File([bytes], 'big-preview.jpg', { type: 'image/jpeg' })
    const { sources, refused } = await prepareSources(
      [{ file: photo, relativePath: 'big-preview.jpg' }],
      ALL_IMAGE_TYPES,
    )
    expect(refused).toEqual([])
    expect(sources.map(({ meta }) => [meta.format, meta.width, meta.height])).toEqual([
      ['jpeg', 64, 48],
    ])
  })

  it('refuses everything when Files has no branch yet', async () => {
    const { refused } = await prepareSources([file('photo.jpg')], new Set())
    expect(refused[0]).toMatchObject({ code: 'no_branches' })
  })
})
