import type { Rect } from './mapPresentation'
import type { MapColors } from './noteMapPicture'
import { drawText, pngScale, type Picture, type TextLine } from './picture'

/** Any CSS colour of the current theme as `#rrggbb`, which every SVG reader knows. */
export function colorReader(): (css: string) => string {
  const root = getComputedStyle(document.documentElement)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const known = new Map<string, string>()
  return (css) => {
    let color = known.get(css)
    if (!color) {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = css.replace(/var\((--[\w-]+)\)/g, (_, name: string) => root.getPropertyValue(name).trim())
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      color = `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`
      known.set(css, color)
    }
    return color
  }
}

export function mapColors(read: (css: string) => string): MapColors {
  return {
    bg: read('var(--bg)'), elevated: read('var(--bg-elev)'), border: read('var(--border)'),
    text: read('var(--text)'), muted: read('var(--muted)')
  }
}

/** Places on screen as places in a drawing: from the corner of `origin`, before any zoom. */
export function measureFrom(origin: Element, zoom = 1): (rect: DOMRect) => Rect {
  const from = origin.getBoundingClientRect()
  return (rect) => ({
    x: (rect.left - from.left) / zoom, y: (rect.top - from.top) / zoom,
    width: rect.width / zoom, height: rect.height / zoom
  })
}

/** An HTML label as it is wrapped on screen, since an SVG cannot wrap text itself. */
export function drawHtmlText(
  element: Element, place: (rect: DOMRect) => Rect, read: (css: string) => string, halo?: string
): ReturnType<typeof drawText> {
  const style = getComputedStyle(element)
  const size = parseFloat(style.fontSize)
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText('x')
  const lines: TextLine[] = []
  const range = document.createRange()
  const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let top = -Infinity
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    let offset = 0
    for (const char of node.textContent ?? '') {
      range.setStart(node, offset)
      range.setEnd(node, offset += char.length)
      const drawn = range.getClientRects()[0]
      if (!drawn) continue
      const rect = place(drawn)
      if (rect.y > top + size / 2) {
        top = rect.y
        lines.push({ text: '', x: rect.x, y: rect.y + rect.height * ascent / (ascent + descent) })
      }
      const line = lines.at(-1)!
      line.x = Math.min(line.x, rect.x)
      line.text += char
    }
  }
  return drawText(
    lines.map((line) => ({ ...line, text: line.text.trim() })).filter((line) => line.text),
    { size, weight: Number(style.fontWeight), fill: read(style.color), halo },
    place(element.getBoundingClientRect())
  )
}

/** The picture as PNG bytes, and how much of the usual size a very large map had to give up. */
export async function pngBytes({ svg, width, height }: Picture): Promise<{ bytes: Uint8Array; scale: number }> {
  const scale = pngScale(width, height)
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(width * scale))
    canvas.height = Math.max(1, Math.floor(height * scale))
    const ctx = canvas.getContext('2d')!
    // In strips: drawing a very large map in one go holds up the window for seconds.
    const strips = Math.ceil(canvas.width * canvas.height / 1_000_000)
    for (let i = 0; i < strips; i++) {
      const top = Math.round(canvas.height * i / strips)
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, top, canvas.width, Math.round(canvas.height * (i + 1) / strips) - top)
      ctx.clip()
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      ctx.restore()
      await new Promise((next) => setTimeout(next))
    }
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
    if (!blob) throw new Error('This map is too large for a PNG. Save it as an SVG instead.')
    return { bytes: new Uint8Array(await blob.arrayBuffer()), scale }
  } finally {
    URL.revokeObjectURL(url)
  }
}
