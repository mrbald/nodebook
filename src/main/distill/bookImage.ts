import { createHash } from 'node:crypto'
import { MAX_FIGURE_BYTES } from './captureFigures'
import { completeFigureImage, figureImageDimensions } from './figureImage'

/** Keep only PNG chunks required to display the exported pixels. */
export const pixelChunks = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'])

export async function cleanBookFigure(input: Uint8Array): Promise<{ id: string; ext: 'png'; bytes: Uint8Array }> {
  const shape = figureImageDimensions(input)
  if (!shape || input.byteLength > MAX_FIGURE_BYTES || !shape[1] || !shape[2] ||
      shape[1] * shape[2] > 32_000_000 || !completeFigureImage(input, shape[0])) {
    throw new Error('This figure cannot be exported as a verified image.')
  }
  const { loadImage, createCanvas } = await import('@napi-rs/canvas')
  const image = await loadImage(Buffer.from(input))
  if (image.width * image.height > 32_000_000) throw new Error('Figure is too large to export.')
  const canvas = createCanvas(image.width, image.height)
  canvas.getContext('2d').drawImage(image, 0, 0)
  const png = await canvas.encode('png')
  const parts = [png.subarray(0, 8)]
  for (let i = 8; i < png.length;) {
    const end = i + png.readUInt32BE(i) + 12
    if (pixelChunks.has(png.toString('ascii', i + 4, i + 8))) parts.push(png.subarray(i, end))
    i = end
  }
  const bytes = Buffer.concat(parts)
  if (bytes.byteLength > MAX_FIGURE_BYTES) throw new Error('Exported figure exceeds the image size limit.')
  return { id: createHash('sha256').update(bytes).digest('hex'), ext: 'png', bytes }
}
