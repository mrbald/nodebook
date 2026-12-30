import type { PictureTarget } from '../shared/types'

export type PictureFormat = PictureTarget['format']

/** A file name to offer for a note's or a map's title. */
export function pictureName(name: unknown): string {
  const clean = String(name ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
  return Array.from(clean).slice(0, 120).join('').trim() || 'Map'
}

/** SVG is the first choice in the dialog, so it is also what any other ending means. */
export function pictureFormat(path: string): PictureFormat {
  return /\.png$/i.test(path) ? 'png' : 'svg'
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** The bytes to write, or an error when the window sent something else. */
export function pictureBytes(format: PictureFormat, data: unknown): Buffer {
  if (format === 'svg' && typeof data === 'string' && data.startsWith('<svg ')) return Buffer.from(data, 'utf8')
  if (format === 'png' && data instanceof Uint8Array) {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    if (bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return bytes
  }
  throw new Error('The picture could not be drawn.')
}
