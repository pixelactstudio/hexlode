import { describe, expect, it } from 'vitest'

import {
  createStripThumbnails,
  scrollToShow,
  steppedSample,
  stripWindow,
} from '#/features/studio/sample-strip'

describe('stripWindow', () => {
  it('mounts only the images in view, plus a few either side', () => {
    // 1,000 images 80 pixels apart; the strip shows 800 pixels from 4,000.
    expect(
      stripWindow({ scroll: 4000, viewport: 800, itemSize: 80, count: 1000, overscan: 2 }),
    ).toEqual({ start: 48, end: 62 })
  })

  it('stays within the list at both ends', () => {
    expect(stripWindow({ scroll: 0, viewport: 800, itemSize: 80, count: 5, overscan: 2 })).toEqual({
      start: 0,
      end: 5,
    })
    expect(
      stripWindow({ scroll: 99_999, viewport: 800, itemSize: 80, count: 20, overscan: 2 }),
    ).toEqual({ start: 8, end: 20 })
  })
})

describe('steppedSample', () => {
  const files = ['a', 'b', 'c']

  it('moves to the next or previous image and stops at the ends', () => {
    expect(steppedSample(files, 'b', 1)).toBe(2)
    expect(steppedSample(files, 'b', -1)).toBe(0)
    expect(steppedSample(files, 'c', 1)).toBeNull()
    expect(steppedSample(files, 'a', -1)).toBeNull()
  })

  it('starts at the first image when no sample is set', () => {
    expect(steppedSample(files, null, 1)).toBe(0)
    expect(steppedSample([], null, 1)).toBeNull()
  })
})

describe('scrollToShow', () => {
  const view = { viewport: 400, itemSize: 80 }

  it('scrolls only when the image is outside the view', () => {
    expect(scrollToShow(2, { ...view, scroll: 0 })).toBeNull()
    expect(scrollToShow(9, { ...view, scroll: 0 })).toBe(400)
    expect(scrollToShow(1, { ...view, scroll: 400 })).toBe(80)
  })
})

/** A thumbnailer stand-in that answers when told to, recording what it was asked for. */
function manualRender() {
  const asked: string[] = []
  const answers: Array<(blob: Blob) => void> = []
  const fails: Array<(reason: Error) => void> = []
  return {
    asked,
    render: (_file: Blob, name: string) =>
      new Promise<Blob>((resolve, reject) => {
        asked.push(name)
        answers.push(resolve)
        fails.push(reject)
      }),
    answer: (index: number) => answers[index](new Blob([`png ${index}`], { type: 'image/png' })),
    fail: (index: number) => fails[index](new Error('Cannot draw')),
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createStripThumbnails', () => {
  it('draws one image at a time, the most recently wanted first', async () => {
    const worker = manualRender()
    const thumbnails = createStripThumbnails(worker.render)
    const seen: Record<string, string | null> = {}
    for (const name of ['a', 'b', 'c']) {
      thumbnails.want(name, new Blob([name]), name, (url) => {
        seen[name] = url
      })
    }
    expect(worker.asked).toEqual(['a'])
    worker.answer(0)
    await tick()
    expect(seen.a).toMatch(/^blob:/)
    expect(worker.asked).toEqual(['a', 'c'])
    worker.fail(1)
    await tick()
    expect(seen.c).toBeNull()
    expect(worker.asked).toEqual(['a', 'c', 'b'])
    thumbnails.dispose()
  })

  it('never draws an image scrolled away before its turn, and keeps drawn ones', async () => {
    const worker = manualRender()
    const thumbnails = createStripThumbnails(worker.render)
    thumbnails.want('a', new Blob(['a']), 'a', () => {})
    const leave = thumbnails.want('b', new Blob(['b']), 'b', () => {})
    leave()
    worker.answer(0)
    await tick()
    expect(worker.asked).toEqual(['a'])
    let again: string | null | undefined
    thumbnails.want('a', new Blob(['a']), 'a', (url) => {
      again = url
    })
    expect(again).toMatch(/^blob:/)
    expect(worker.asked).toEqual(['a'])
    thumbnails.dispose()
  })

  it('drops the oldest drawn images past its limit, but not ones on screen', async () => {
    const worker = manualRender()
    const thumbnails = createStripThumbnails(worker.render, { keep: 1 })
    const leaveA = thumbnails.want('a', new Blob(['a']), 'a', () => {})
    worker.answer(0)
    await tick()
    leaveA()
    thumbnails.want('b', new Blob(['b']), 'b', () => {})
    worker.answer(1)
    await tick()
    thumbnails.want('c', new Blob(['c']), 'c', () => {})
    worker.answer(2)
    await tick()
    // a left the screen and was pushed out, so it is drawn again; b and c are on screen and kept.
    thumbnails.want('a', new Blob(['a']), 'a', () => {})
    thumbnails.want('b', new Blob(['b']), 'b', () => {})
    expect(worker.asked).toEqual(['a', 'b', 'c', 'a'])
    thumbnails.dispose()
  })
})
