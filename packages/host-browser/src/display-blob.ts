import type { Pixels } from '@hexlode/core/images'

/** A PNG for showing pixels in the interface. Not used for any output file. */
export async function displayBlob(pixels: Pixels) {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Previews need canvas support.')
  context.putImageData(
    new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height),
    0,
    0,
  )
  return canvas.convertToBlob({ type: 'image/png' })
}
