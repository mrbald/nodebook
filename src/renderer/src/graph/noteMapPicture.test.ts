import { describe, expect, it } from 'vitest'
import { drawNoteMap, placePictureTitles, type PictureLink, type PictureNode } from './noteMapPicture'

const colors = { bg: '#111111', elevated: '#222222', border: '#333333', text: '#eeeeee', muted: '#777777' }
const measure = (text: string): number => text.length * 6
const node = (name: string, x: number, y: number, more: Partial<PictureNode> = {}): PictureNode => ({
  name, point: { x, y }, radius: 4, fill: '#7aa2f7', theme: false, ghost: false, focus: false, pinned: false, ...more
})
const link = (more: Partial<PictureLink> = {}): PictureLink => ({
  geometry: { line: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }, color: '#777777', arrow: true, ...more
})
const draw = (nodes: PictureNode[], links: PictureLink[] = [], cardScale = 1, hiddenCount?: number): ReturnType<typeof drawNoteMap> =>
  drawNoteMap({ title: 'Test map', nodes, links, cardScale, colors, measure, hiddenCount })
/** Titles drawn, without the halo behind each. */
const titles = (svg: string): number => svg.match(/text-anchor="middle" fill="#eeeeee"/g)?.length ?? 0

describe('a picture of a map of dots', () => {
  it('is no larger than its titles need, and shows them all', () => {
    const { svg, width } = draw([node('Alpha', 0, 0), node('Beta', 1, 0), node('Gamma', 0, 1)])
    expect(titles(svg)).toBe(3)
    expect(width).toBeLessThan(640)
  })

  it('wraps a long title instead of leaving it out', () => {
    const { svg } = draw([node('A title that is much too long to stand on one line of a picture', 0, 0), node('B', 10, 10)])
    expect(titles(svg)).toBe(2)
    expect(svg).toMatch(/<text[^>]*>A title that is much too long<\/text>/)
  })

  it('keeps the leading titles of a crowded map, names the rest, and stays small enough to read whole', () => {
    const crowd = Array.from({ length: 1500 }, (_, i) => node(`Crowded note ${i}`, i % 40, Math.floor(i / 40)))
    const { svg, width, height } = draw(crowd)
    expect(titles(svg)).toBeLessThan(1500)
    expect(Math.max(width, height)).toBeLessThan(1900)
    expect(svg).toContain('>Crowded note 0</text>')
    expect(svg.match(/<g><title>/g)).toHaveLength(1500)
    expect(svg).toMatch(/[\d,]+ notes drawn without a title\./)
  })

  it('lights the links of a selected note and fades the others', () => {
    const { svg } = draw([node('A', 0, 0), node('B', 100, 0)], [
      link({ emphasis: 'lit', color: '#e06c75' }), link({ emphasis: 'faded', dash: '4 3' })
    ])
    expect(svg).toMatch(/<g opacity="0.95"><path[^>]* stroke="#e06c75" stroke-width="1.25"/)
    expect(svg).toMatch(/<g opacity="0.14"><path[^>]* stroke-dasharray="4 3"/)
  })

  it('tells themes, missing, pinned and central notes apart', () => {
    const { svg } = draw([
      node('Theme', 0, 0, { theme: true }), node('Missing', 50, 0, { ghost: true }),
      node('Pinned', 0, 50, { pinned: true }), node('Centre', 50, 50, { focus: true })
    ])
    expect(svg).toMatch(/<title>Theme<\/title><path/)
    expect(svg).toMatch(/<title>Missing<\/title><circle[^>]* fill="#111111" stroke="#777777"[^>]* stroke-dasharray="2 1"/)
    expect(svg).toMatch(/<title>Pinned<\/title><circle[^>]* stroke="#eeeeee" stroke-width="1.5" stroke-dasharray="2 2"/)
    expect(svg).toMatch(/<title>Centre<\/title><circle[^>]* stroke="#eeeeee" stroke-width="1.25"\/>/)
  })

  it('says how much of a larger vault it leaves out', () => {
    expect(draw([node('A', 0, 0)], [], 1, 1300).svg)
      .toContain('A map of 1 note joined by 0 links. 1,300 more notes not shown. Notes: A.')
  })
})

describe('a picture of a map of cards', () => {
  const card = { lines: ['Two', 'lines'], width: 80, height: 46 }

  it('draws cards at reading size however far the layout shrank them', () => {
    const { svg, width } = draw([node('Two lines', 0, 0, { card }), node('Two lines', 50, 0, { card })], [link({
      geometry: { path: '', automatic: true, sections: [[{ x: 20, y: 0 }, { x: 30, y: 0 }]] }
    })], 0.5)
    expect(svg).toContain('width="80" height="46"')
    expect(svg).toContain('font-size="14"')
    expect(svg).toContain('d="M40 0L60 0"')
    expect(width).toBe(180 + 1 + 48 + 1)
  })
})

describe('a picture of a large routed map', () => {
  const card = { lines: ['Far away'], width: 90, height: 30 }
  const far = {
    title: 'Large map', cardScale: 0.1, colors, measure,
    nodes: [node('Here', 0, 0, { card }), node('Far away', 1000, 0, { card })],
    links: [link({ geometry: { path: '', automatic: true, sections: [[{ x: 5, y: 0 }, { x: 995, y: 0 }]] } })]
  }

  it('is drawn as dots with titles, so that it can be read whole', () => {
    const { svg, width } = drawNoteMap(far)
    expect(width).toBeLessThan(700)
    expect(titles(svg)).toBe(2)
    expect(svg).not.toContain('rx="3"')
    expect(svg).not.toContain('fill="#777777"')
  })

  it('keeps its cards when the reader has zoomed in to them', () => {
    const { svg, width } = drawNoteMap({ ...far, cardsInView: true })
    expect(width).toBeGreaterThan(10_000)
    expect(svg.match(/rx="3"/g)).toHaveLength(2)
  })
})

describe('placePictureTitles', () => {
  const title = { radius: 4, width: 40, height: 18 }

  it('lets only the leading titles cover a dot', () => {
    const hub = { ...title, point: { x: 0, y: 0 } }
    const ring = Array.from({ length: 40 }, (_, i) => ({
      ...title, point: { x: 12 * Math.cos(i * Math.PI / 20), y: 12 * Math.sin(i * Math.PI / 20) }
    }))
    expect(placePictureTitles([hub, ...ring])[0]).toBeUndefined()
    expect(placePictureTitles([hub, ...ring], 1)[0]).toBeDefined()
  })
})
