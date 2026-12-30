import type { Point } from './layout'
import type { Rect } from './mapPresentation'

/**
 * Draws a map as a self-contained SVG. A caller lists what to draw, back to
 * front, and the frame grows around it. Every colour arrives resolved and every
 * title goes in as text, so the file needs nothing from Nodebook to look right.
 */
export interface Picture {
  svg: string
  width: number
  height: number
}

interface Mark {
  svg: string
  /** The space it takes, including its outline. */
  box: Rect
}

export interface Paint {
  fill?: string
  stroke?: string
  strokeWidth?: number
  dash?: string
  opacity?: number
}

export interface TextStyle {
  size: number
  weight?: number
  fill: string
  /** Drawn behind the letters, so that a line crossing them stays legible. */
  halo?: string
}

export interface TextLine extends Point {
  text: string
}

const MARGIN = 24
const FONTS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif"
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const NOT_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu

/** Text from a note, safe inside an element or an attribute. */
export function xmlText(text: string): string {
  return text.replace(NOT_XML, '').replace(/\s+/g, ' ').replace(/[&<>"]/g, (char) => ESCAPES[char])
}

const num = (value: number): number => Math.round(value * 100) / 100

function attributes(values: Record<string, string | number | undefined>): string {
  return Object.entries(values).map(([name, value]) => value === undefined
    ? '' : ` ${name}="${typeof value === 'number' ? num(value) : xmlText(value)}"`).join('')
}

const paintAttributes = ({ fill = 'none', stroke, strokeWidth, dash, opacity }: Paint): string => attributes({
  fill, stroke, 'stroke-width': strokeWidth, 'stroke-dasharray': dash, opacity
})

const outset = (rect: Rect, by: number): Rect => ({
  x: rect.x - by, y: rect.y - by, width: rect.width + 2 * by, height: rect.height + 2 * by
})

export function bounds(points: Iterable<Point>): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const { x, y } of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return left === Infinity ? { x: 0, y: 0, width: 0, height: 0 }
    : { x: left, y: top, width: right - left, height: bottom - top }
}

/** Straight sections, or one Bézier curve when `curved`. */
export function drawLink(sections: Point[][], paint: Paint, { curved = false, arrow = false } = {}): Mark {
  const at = ({ x, y }: Point): string => `${num(x)} ${num(y)}`
  const d = sections.map(([start, ...rest]) => curved
    ? `M${at(start)} ${rest.length === 2 ? 'Q' : 'C'}${rest.map(at).join(' ')}`
    : `M${at(start)}${rest.map((point) => `L${at(point)}`).join('')}`).join('')
  const line = `<path d="${d}"${paintAttributes({ ...paint, opacity: undefined })} stroke-linejoin="round"/>`
  const last = sections.at(-1)!
  // One opacity for both, or the line would show through its own arrowhead.
  const svg = `<g${attributes({ opacity: paint.opacity })}>${line}${arrow ? arrowhead(last, paint.stroke!) : ''}</g>`
  return { svg, box: outset(bounds(sections.flat()), 3) }
}

function arrowhead(points: Point[], fill: string): string {
  const tip = points.at(-1)!
  const from = [...points].reverse().find(({ x, y }) => x !== tip.x || y !== tip.y)
  if (!from) return ''
  const length = Math.hypot(tip.x - from.x, tip.y - from.y)
  const dx = (tip.x - from.x) / length
  const dy = (tip.y - from.y) / length
  const corner = (side: number): string => `${num(tip.x - 6 * dx - 3 * side * dy)} ${num(tip.y - 6 * dy + 3 * side * dx)}`
  return `<path d="M${corner(1)}L${num(tip.x)} ${num(tip.y)}L${corner(-1)}Z"${attributes({ fill })}/>`
}

export function drawGlyph({ x, y }: Point, radius: number, diamond: boolean, paint: Paint): Mark {
  const r = num(radius)
  const svg = diamond
    ? `<path d="M${num(x)} ${num(y - r)}l${r} ${r}l${-r} ${r}l${-r} ${-r}Z"${paintAttributes(paint)}/>`
    : `<circle${attributes({ cx: x, cy: y, r })}${paintAttributes(paint)}/>`
  return { svg, box: outset({ x, y, width: 0, height: 0 }, radius + (paint.strokeWidth ?? 0)) }
}

export function drawCard(rect: Rect, radius: number, paint: Paint): Mark {
  return {
    svg: `<rect${attributes({ ...rect, rx: radius })}${paintAttributes(paint)}/>`,
    box: outset(rect, (paint.strokeWidth ?? 0) / 2)
  }
}

/**
 * Lines of text at their baselines, inside a box the caller has measured. Each
 * line is its own element: macOS ignores the position of a <tspan>, and would
 * pile every title up in one corner.
 */
export function drawText(lines: TextLine[], style: TextStyle, box: Rect, centred = false): Mark {
  const drawn = lines.map(({ x, y, text }) => `<text${attributes({ x, y })}>${xmlText(text)}</text>`).join('')
  const shared = attributes({
    'font-size': style.size, 'font-weight': style.weight, 'text-anchor': centred ? 'middle' : undefined
  })
  // A separate copy, because not every program draws an outline behind its own letters.
  const halo = style.halo
    ? `<g aria-hidden="true"${shared}${attributes({
      fill: style.halo, stroke: style.halo, 'stroke-width': 2.5, 'stroke-linejoin': 'round'
    })}>${drawn}</g>` : ''
  return { svg: `${halo}<g${shared}${attributes({ fill: style.fill })}>${drawn}</g>`, box }
}

/** Parts of one thing on the map. A browser shows its name on hover. */
export function drawGroup(name: string, marks: Mark[]): Mark {
  return {
    svg: `<g><title>${xmlText(name)}</title>${marks.map(({ svg }) => svg).join('')}</g>`,
    box: around(marks)
  }
}

function around(marks: Mark[]): Rect {
  return bounds(marks.flatMap(({ box }) => [box, { x: box.x + box.width, y: box.y + box.height }]))
}

export function drawPicture({ title, description, background, marks }: {
  title: string
  description: string
  background: string
  marks: Mark[]
}): Picture {
  const frame = outset(around(marks), MARGIN)
  const x = Math.floor(frame.x)
  const y = Math.floor(frame.y)
  const width = Math.ceil(frame.x + frame.width) - x
  const height = Math.ceil(frame.y + frame.height) - y
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}"` +
    ` width="${width}" height="${height}" role="img" aria-labelledby="map-title" aria-describedby="map-desc"${attributes({ 'font-family': FONTS })}>\n` +
    `<title id="map-title">${xmlText(title)}</title>\n<desc id="map-desc">${xmlText(description)}</desc>\n` +
    `<rect${attributes({ x, y, width, height, fill: background })}/>\n` +
    `${marks.map((mark) => mark.svg).join('\n')}\n</svg>\n`
  return { svg, width, height }
}

/** Names for a description, without reading out a whole vault. */
export function nameList(names: string[], limit = 60): string {
  const rest = names.length - limit
  return rest > 0 ? `${names.slice(0, limit).join(', ')} and ${rest.toLocaleString()} more` : names.join(', ')
}

/** Twice the drawn size, or as much of that as a canvas and a reader's memory allow. */
export function pngScale(width: number, height: number): number {
  const MAX_SIDE = 16_000
  const MAX_PIXELS = 64_000_000
  return Math.min(2, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)))
}
