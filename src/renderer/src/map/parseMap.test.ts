import { describe, it, expect } from 'vitest'
import { parseMap } from './parseMap'

const MAP = `# Project Map

- [[Root Note]]
  - [[Child A]]
    - a plain grandchild
  - [[Child B]]
- [[Another Root]]

## Edges
- [[Child A]] depends_on [[Child B]]
- [[Root Note]] relates_to [[Another Root]]
`

describe('parseMap', () => {
  it('reads the title from the first H1', () => {
    expect(parseMap(MAP).title).toBe('Project Map')
    expect(parseMap('- just a list').title).toBeNull()
  })

  it('builds the containment tree from indentation', () => {
    const { nodes } = parseMap(MAP)
    expect(nodes.map((n) => n.label)).toEqual(['Root Note', 'Another Root'])
    const root = nodes[0]
    expect(root.children.map((n) => n.label)).toEqual(['Child A', 'Child B'])
    expect(root.children[0].children.map((n) => n.label)).toEqual(['a plain grandchild'])
  })

  it('reads a file with Windows line endings the same way', () => {
    expect(parseMap(MAP.replaceAll('\n', '\r\n'))).toEqual(parseMap(MAP))
  })

  it('does not show the lists in a header as items', () => {
    expect(parseMap(`---\naliases:\n  - Plan\n---\n${MAP}`)).toEqual(parseMap(MAP))
  })

  it('captures wikilink targets and leaves plain labels without one', () => {
    const { nodes } = parseMap(MAP)
    expect(nodes[0].target).toBe('Root Note')
    expect(nodes[0].children[0].children[0].target).toBeUndefined()
  })

  it('parses the Edges section into triples', () => {
    expect(parseMap(MAP).edges).toEqual([
      { source: 'Child A', relation: 'depends_on', target: 'Child B' },
      { source: 'Root Note', relation: 'relates_to', target: 'Another Root' }
    ])
  })

  it('takes a first `#` heading above every item for the title, even one that says Edges', () => {
    const map = parseMap('# Edges\n\n- [[A]]\n\n## Edges\n- [[A]] likes [[B]]\n')
    expect(map).toMatchObject({ title: 'Edges', nodes: [{ target: 'A' }], edges: [{ source: 'A', target: 'B' }] })
    for (const above of ['# Mine\n\n', '- [[A]]\n\n']) {
      expect(parseMap(`${above}# Edges\n- [[A]] likes [[B]]\n`).edges).toHaveLength(1)
    }
  })

  it('does not treat outline bullets as edges, and ignores non-edge bullets under Edges', () => {
    const { nodes, edges } = parseMap('- [[A]]\n- [[B]]\n\n## Edges\n- not an edge line\n')
    expect(nodes).toHaveLength(2)
    expect(edges).toHaveLength(0)
  })

  it('strips alias and heading anchors from targets', () => {
    const { nodes } = parseMap('- [[Target|Shown]]\n- [[Other#Section]]')
    expect(nodes[0].label).toBe('Shown')
    expect(nodes[0].target).toBe('Target')
    expect(nodes[1].target).toBe('Other')
  })

  it('shows a link to a heading of the map itself', () => {
    expect(parseMap('- [[#Later]]').nodes).toEqual([{ label: '#Later', target: '', heading: 'Later', children: [] }])
  })

  it('keeps the heading a link names', () => {
    const { nodes, edges } = parseMap('- [[Other#Section|Shown]]\n- [[Plain]]\n\n## Edges\n- [[A#One]] cites [[B]]\n')
    expect(nodes.map((n) => n.heading)).toEqual(['Section', undefined])
    expect(edges).toEqual([{ source: 'A', sourceHeading: 'One', relation: 'cites', target: 'B' }])
  })
})
