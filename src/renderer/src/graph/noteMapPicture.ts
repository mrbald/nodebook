import type { Point } from './layout'
import type { EdgeGeometry } from './edgeNavigationGeometry'
import { LABEL_FONT_SIZE, LABEL_LINE_HEIGHT, type NodeLabel } from './graphGeometry'
import { LabelGrid, MAP_LABEL_FONT, MAP_LABEL_LINE, wrapTitle, type Rect } from './mapPresentation'
import {
  bounds, drawCard, drawGlyph, drawGroup, drawLink, drawPicture, drawText, nameList, type Paint, type Picture
} from './picture'

export interface PictureNode {
  name: string
  point: Point
  radius: number
  fill: string
  theme: boolean
  ghost: boolean
  focus: boolean
  pinned: boolean
  /** Drawn as a card with its title inside, on a routed map. */
  card?: NodeLabel
}

export interface PictureLink {
  geometry: EdgeGeometry
  color: string
  /** Lit or faded because a note is selected. */
  emphasis?: 'lit' | 'faded'
  arrow: boolean
  dash?: string
}

export interface MapColors {
  bg: string
  elevated: string
  border: string
  text: string
  muted: string
}

interface NoteMap {
  title: string
  /** In order of importance: the first titles are the last to be left out. */
  nodes: PictureNode[]
  links: PictureLink[]
  /** How far the layout shrank its cards. The picture undoes it. */
  cardScale: number
  /** The reader is zoomed in far enough to see the cards. */
  cardsInView?: boolean
  colors: MapColors
  measure: (text: string) => number
  /** Notes the map leaves out, when it shows only part of a larger set. */
  hiddenCount?: number
}

const SMALLEST = 480
const LARGEST = 1600
const TITLE_WIDTH = 180
/** The widest map of cards whose titles can still be read with the whole picture in view. */
const LARGEST_CARDS = 2400
/** With more links than this, strong lines would hide the notes. */
const MANY_LINKS = 800
/** On a crowded map, how many leading titles may cover a dot rather than be left out. */
const KEPT_TITLES = 20

/**
 * Title boxes in map order, `undefined` where a title has no free place. The
 * first `kept` may cover other notes' dots: a hub sits in the thick of them.
 */
export function placePictureTitles(
  titles: { point: Point; radius: number; width: number; height: number }[], kept = 0
): (Rect | undefined)[] {
  const span = bounds(titles.map(({ point }) => point))
  const markers = new LabelGrid(span.width)
  const placed = new LabelGrid(span.width)
  for (const { point: { x, y }, radius } of titles) {
    const r = radius + 1.5
    markers.add({ x: x - r, y: y - r, width: 2 * r, height: 2 * r })
  }
  return titles.map(({ point: { x, y }, radius, width, height }, i) => {
    const gap = radius + 3
    const free = [
      { x: x - width / 2, y: y + gap },
      { x: x - width / 2, y: y - gap - height },
      { x: x + gap, y: y - height / 2 },
      { x: x - gap - width, y: y - height / 2 }
    ].map((corner) => ({ ...corner, width, height }))
      .filter((option) => !placed.overlaps(option))
    const box = free.find((option) => !markers.overlaps(option)) ?? (i < kept ? free[0] : undefined)
    if (box) placed.add(box)
    return box
  })
}

/**
 * A large map of cards is specks when seen whole, so it is drawn as the dots the
 * screen shows from afar, unless the reader has come close enough to see cards.
 */
function showsCards({ nodes, cardScale, cardsInView }: NoteMap): boolean {
  if (!nodes.some(({ card }) => card)) return false
  const { width, height } = bounds(nodes.map(({ point }) => point))
  return !!cardsInView || Math.max(width, height) / cardScale <= LARGEST_CARDS
}

/**
 * A map of dots has no natural size, so it is drawn as small as it can be with
 * every title in place: the smaller the picture, the larger its text on a slide.
 * A crowded map stops growing at a size that is still readable when shown whole,
 * and the least connected notes go without a title there.
 */
function spreadTitles(nodes: PictureNode[], measure: NoteMap['measure']): {
  scale: number; lines: string[][]; boxes: (Rect | undefined)[]
} {
  const lines = nodes.map(({ name }) => wrapTitle(name, TITLE_WIDTH, measure))
  const sizes = lines.map((text) => ({
    width: Math.max(0, ...text.map(measure)) + 8,
    height: text.length * MAP_LABEL_LINE + 2
  }))
  const { width, height } = bounds(nodes.map(({ point }) => point))
  const span = Math.max(width, height)
  for (let size = SMALLEST; ; size = Math.min(LARGEST, size * 1.2)) {
    const scale = span ? size / span : 1
    const titles = nodes.map(({ point, radius }, i) => ({
      point: { x: point.x * scale, y: point.y * scale }, radius, ...sizes[i]
    }))
    const boxes = placePictureTitles(titles)
    if (boxes.every(Boolean)) return { scale, lines, boxes }
    if (!span || size === LARGEST) return { scale, lines, boxes: placePictureTitles(titles, KEPT_TITLES) }
  }
}

function outline(node: PictureNode, colors: MapColors, plain: Paint): Paint {
  if (node.pinned) return { stroke: colors.text, strokeWidth: 1.5, dash: '2 2' }
  if (node.focus) return { stroke: colors.text, strokeWidth: 1.25, dash: node.ghost ? '2 1' : undefined }
  return node.ghost ? { ...plain, stroke: colors.muted, dash: '2 1' } : plain
}

export function drawNoteMap(map: NoteMap): Picture {
  const { title, nodes, links, cardScale, colors, measure, hiddenCount = 0 } = map
  const cards = showsCards(map)
  const spread = cards ? null : spreadTitles(nodes, measure)
  const scale = spread?.scale ?? 1 / cardScale
  const at = ({ x, y }: Point): Point => ({ x: x * scale, y: y * scale })

  // Nobody can point at a line in a picture, so it draws them stronger than the screen does.
  const [plainWidth, plainOpacity] = links.length > MANY_LINKS ? [0.75, 0.26] : [1, 0.5]
  const drawnLinks = links.map(({ geometry, color, emphasis, arrow, dash }) => {
    const straight = 'line' in geometry
    const paint = {
      stroke: color,
      strokeWidth: emphasis === 'lit' ? 1.25 : straight ? plainWidth : 1,
      opacity: emphasis === 'lit' ? 0.95 : emphasis === 'faded' ? 0.2 : straight ? plainOpacity : 0.5,
      dash
    }
    if (straight) return drawLink([geometry.line.map(at)], paint)
    // An arrowhead needs a card to point at. From afar only a selected note's links keep theirs.
    const pointed = arrow && (cards || emphasis === 'lit')
    if ('sections' in geometry) return drawLink(geometry.sections.map((points) => points.map(at)), paint, { arrow: pointed })
    return drawLink([geometry.points.map(at)], paint, { arrow: pointed, curved: true })
  })

  const drawnNodes = nodes.map((node) => {
    const centre = at(node.point)
    const fill = node.ghost ? colors.bg : node.fill
    const plain = { stroke: colors.bg, strokeWidth: 0.8 }
    const { card } = node
    if (!cards || !card) {
      return drawGroup(node.name, [drawGlyph(centre, node.radius, node.theme, { ...outline(node, colors, plain), fill })])
    }
    const left = centre.x - card.width / 2
    const rect = { x: left, y: centre.y - card.height / 2, width: card.width, height: card.height }
    const glyph = node.ghost ? { ...plain, stroke: colors.muted, dash: '2 1' } : plain
    return drawGroup(node.name, [
      drawCard(rect, 3, {
        ...outline(node, colors, { stroke: colors.border, strokeWidth: 1 }), fill: node.ghost ? colors.bg : colors.elevated
      }),
      drawGlyph({ x: left + 12, y: centre.y }, node.radius, node.theme, { ...glyph, fill }),
      drawText(card.lines.map((text, i) => ({
        text, x: left + 24, y: centre.y + 5 + LABEL_LINE_HEIGHT * (i - (card.lines.length - 1) / 2)
      })), { size: LABEL_FONT_SIZE, fill: node.ghost ? colors.muted : colors.text }, rect)
    ])
  })

  // Above every dot, as on screen.
  const drawnTitles = spread ? spread.boxes.flatMap((box, i) => box ? [drawText(
    spread.lines[i].map((text, line) => ({ text, x: box.x + box.width / 2, y: box.y + 13 + line * MAP_LABEL_LINE })),
    { size: MAP_LABEL_FONT, fill: colors.text, halo: colors.bg }, box, true
  )] : []) : []

  const untitled = spread ? nodes.length - drawnTitles.length : 0
  const count = (n: number, one: string): string => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`
  return drawPicture({
    title,
    description: [
      `A map of ${count(nodes.length, 'note')} joined by ${count(links.length, 'link')}.`,
      hiddenCount ? `${count(hiddenCount, 'more note')} not shown.` : '',
      untitled ? `${count(untitled, 'note')} drawn without a title.` : '',
      `Notes: ${nameList(nodes.map(({ name }) => name))}.`
    ].filter(Boolean).join(' '),
    background: colors.bg,
    marks: [...drawnLinks, ...drawnNodes, ...drawnTitles]
  })
}
