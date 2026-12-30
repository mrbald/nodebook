import { describe, expect, it } from 'vitest'
import { drawCard, drawGlyph, drawGroup, drawLink, drawPicture, drawText, nameList, pngScale, xmlText } from './picture'

const picture = (marks: Parameters<typeof drawPicture>[0]['marks'], title = 'A map'): ReturnType<typeof drawPicture> =>
  drawPicture({ title, description: 'Two notes.', background: '#ffffff', marks })

describe('xmlText', () => {
  it('keeps a title as text whatever it holds', () => {
    expect(xmlText('<script>alert("1")</script> & \'x\'')).toBe('&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; \'x\'')
    expect(xmlText('tab\there\nand \u0000\u0008\uFFFF\uD800end 🗺')).toBe('tab here and end 🗺')
  })
})

describe('drawPicture', () => {
  it('grows its frame around every mark, with a margin', () => {
    const { svg, width, height } = picture([
      drawGlyph({ x: -100, y: 0 }, 5, false, { fill: '#000000' }),
      drawCard({ x: 40, y: 20, width: 60, height: 30 }, 3, { fill: '#ffffff', stroke: '#000000', strokeWidth: 2 })
    ])
    expect(svg).toContain('viewBox="-129 -29 254 104"')
    expect([width, height]).toEqual([254, 104])
  })

  it('names and describes itself, and refers to nothing outside', () => {
    const { svg } = picture([drawGroup('<img src=x onerror=1>', [
      drawText([{ text: '<img src=x onerror=1>', x: 0, y: 0 }], { size: 12, fill: '#000000', halo: '#ffffff' },
        { x: 0, y: 0, width: 10, height: 10 })
    ])], 'Tom & "Jerry" map')
    expect(svg).toContain('role="img" aria-labelledby="map-title" aria-describedby="map-desc"')
    expect(svg).toContain('<title id="map-title">Tom &amp; &quot;Jerry&quot; map</title>')
    expect(svg).toContain('<desc id="map-desc">Two notes.</desc>')
    expect(svg).not.toMatch(/<(script|img|image|use|a|style|foreignObject)\b|href|url\(|var\(/)
  })

  it('draws an empty map without a broken frame', () => {
    expect(picture([])).toMatchObject({ width: 48, height: 48 })
  })
})

describe('drawText', () => {
  it('gives every line its own place, which macOS does not read from a tspan', () => {
    const { svg } = drawText([{ text: 'Two', x: 1, y: 2 }, { text: 'lines', x: 1, y: 20 }], { size: 12, fill: '#000000' },
      { x: 0, y: 0, width: 30, height: 40 })
    expect(svg).toBe('<g font-size="12" fill="#000000"><text x="1" y="2">Two</text><text x="1" y="20">lines</text></g>')
  })
})

describe('drawLink', () => {
  it('points its arrow along the last stretch', () => {
    const { svg } = drawLink([[{ x: 0, y: 0 }, { x: 0, y: 50 }]], { stroke: '#123456', strokeWidth: 1 }, { arrow: true })
    expect(svg).toContain('<path d="M-3 44L0 50L3 44Z" fill="#123456"/>')
  })

  it('leaves out an arrow that has no direction', () => {
    const { svg } = drawLink([[{ x: 1, y: 1 }, { x: 1, y: 1 }]], { stroke: '#123456' }, { arrow: true })
    expect(svg).not.toContain('fill="#123456"')
  })

  it('draws the curve of a moved note, whatever its number of points', () => {
    const points = [{ x: 0, y: 0 }, { x: 5, y: 9 }, { x: 10, y: 0 }]
    expect(drawLink([points], {}, { curved: true }).svg).toContain('d="M0 0 Q5 9 10 0"')
    expect(drawLink([[...points, { x: 20, y: 0 }]], {}, { curved: true }).svg).toContain('d="M0 0 C5 9 10 0 20 0"')
  })
})

describe('pngScale', () => {
  it('doubles an ordinary map and stops at a size a canvas can hold', () => {
    expect(pngScale(1600, 1200)).toBe(2)
    expect(pngScale(100_000, 1000)).toBeCloseTo(0.16)
    const scale = pngScale(16_000, 10_000)
    expect(16_000 * scale * 10_000 * scale).toBeCloseTo(64_000_000)
  })
})

describe('nameList', () => {
  it('stops before it reads out a whole vault', () => {
    expect(nameList(['A', 'B'])).toBe('A, B')
    expect(nameList(['A', 'B', 'C', 'D'], 2)).toBe('A, B and 2 more')
  })
})
