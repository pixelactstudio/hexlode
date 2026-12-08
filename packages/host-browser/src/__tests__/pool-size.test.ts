import { describe, expect, it } from 'vite-plus/test'

import { choosePoolSize } from '#/pool-size'

describe('choosePoolSize', () => {
  it('uses the cores but leaves one for the page', () => {
    expect(choosePoolSize({ cores: 8, deviceMemoryGb: 8, largestDecodeBytes: 1_000_000 })).toBe(7)
  })

  it('uses fewer workers when large items would not fit in memory', () => {
    // 12 MP decodes to 48 MB; a worker may need five times that.
    expect(choosePoolSize({ cores: 16, deviceMemoryGb: 2, largestDecodeBytes: 48_000_000 })).toBe(4)
  })

  it('always keeps at least one worker', () => {
    expect(choosePoolSize({ cores: 1, deviceMemoryGb: 0.5, largestDecodeBytes: 400_000_000 })).toBe(
      1,
    )
  })
})
