import { convertEntry, type ConvertSettings } from '@hexlode/format'
import type { EncodableFormat, ImageFormat } from '#/engine/types'
import { asImage, codecsOf, encodeImage, keptFormat, keptFormatWarning, pixelsOf, replaceExtension } from '#/images/image-item'
import type { EncodeOptions } from '#/images/types'
import { encodeCost, predictedSize } from '#/engine/cost'
import { defineNode } from '#/nodes/define-node'

export function encodeOptionsFor(
  settings: ConvertSettings,
  format: EncodableFormat,
): EncodeOptions {
  if (format === 'qoi') return { format, options: {} }
  return { format, options: settings[format] } as EncodeOptions
}

export const convertNode = defineNode(convertEntry, {
  simulate: (settings, meta) => {
    const format =
      settings.format === 'original' ? keptFormat(meta.format as ImageFormat) : settings.format
    return [
      {
        port: 'out',
        meta: {
          ...meta,
          format,
          name: replaceExtension(meta.name, format),
          size: predictedSize(meta, format),
        },
      },
    ]
  },
  cost: (settings, meta) =>
    encodeCost(
      meta,
      settings.format === 'original' ? keptFormat(meta.format as ImageFormat) : settings.format,
    ),
  async run(input, settings, context) {
    if (input.mode !== 'each') throw new Error('Convert runs per item.')
    const item = asImage(input.item)
    const codecs = codecsOf(context)
    const own = item.meta.format as ImageFormat
    const format =
      settings.format === 'original'
        ? keptFormat(own, await pixelsOf(item, codecs))
        : settings.format
    const encoded = await encodeImage(
      item,
      encodeOptionsFor(settings, format),
      codecs,
      context.warn,
    )
    const original = item.payload.encoded
    const keepOriginal =
      settings.format === 'original' &&
      settings.keepSmaller &&
      original !== undefined &&
      !item.payload.metadataChanged &&
      (encoded.meta.size ?? 0) >= original.byteLength
    if (keepOriginal) return [{ port: 'out', item }]
    if (settings.format === 'original' && format !== own) context.warn(keptFormatWarning(format))
    return [{ port: 'out', item: encoded }]
  },
})
