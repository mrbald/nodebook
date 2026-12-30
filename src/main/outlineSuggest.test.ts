import { join, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import type { OutlineNote } from '../shared/types'
import type { GraphRows } from './graph'
import { harvest } from './harvest'
import { suggestOutline, type SuggestOptions } from './outlineSuggest'

const root = resolve('outline-test-vault')
const at = (name: string): string => join(root, `${name}.md`)

function rows(content: Record<string, string>): GraphRows {
  const files: GraphRows['files'] = []
  const triples: GraphRows['triples'] = []
  for (const [name, markdown] of Object.entries(content)) {
    const note = harvest(at(name), markdown)
    files.push({ path: at(name), title: name, kind: note.kind })
    triples.push(...note.triples.map((triple) => ({ ...triple, source_file: at(name) })))
  }
  return { files, triples }
}

const vectors = (entries: [string, number[]][]): Map<string, Float32Array> =>
  new Map(entries.map(([name, vector]) => [at(name), Float32Array.from(vector)]))

const suggest = (content: Record<string, string>, options: SuggestOptions = {}, near: [string, number[]][] = []) =>
  suggestOutline(root, rows(content), vectors(near), options)

/** `A(B C(D))`, with `~` before a similar note and `=` before a known one. */
const draw = (notes: OutlineNote[]): string => notes.map(({ title, known, similar, children }) =>
  `${known ? '=' : ''}${similar ? '~' : ''}${title}${children.length ? `(${draw(children)})` : ''}`).join(' ')

const outline = (text: string): SuggestOptions['outline'] => ({ path: join(root, 'Mine.map.md'), text })

describe('suggesting an outline', () => {
  it('puts each note once, under its strongest neighbour nearer the centre', () => {
    const content = {
      Centre: '[[Plain]]\n\nsupports:: [[Named]]',
      Plain: '[[Child]]',
      Named: 'supports:: [[Child]]',
      Child: 'x'
    }
    const found = suggest(content, { centre: at('Centre') })
    expect(draw(found.notes)).toBe('Centre(Named(Child) Plain)')
    expect(found.links).toEqual([{ from: at('Plain'), relation: 'links to', to: at('Child') }])
    const graph = rows(content)
    const reversed = { files: [...graph.files].reverse(), triples: [...graph.triples].reverse() }
    expect(suggestOutline(root, reversed, new Map(), { centre: at('Centre') })).toEqual(found)
  })

  it('starts a whole vault at the themes of its books and the reader\'s own topics, largest first', () => {
    const members = (theme: string, count: number): Record<string, string> => Object.fromEntries(
      Array.from({ length: count }, (_, i) => [`${theme} ${i}`,
        `---\nkind: concept\n---\npart_of:: [[${theme}]]\n\n[[${theme} ${(i + 1) % count}]]`]))
    const found = suggest({
      Pricing: '---\nkind: theme\n---\n', ...members('Pricing', 9),
      Hedging: '---\nkind: theme\n---\n[[Pricing 0]]', ...members('Hedging', 4),
      Garden: '[[Roses]] [[Soil]] [[Bulbs]] [[Compost]] [[Shade]]', Roses: '[[Soil]]', Soil: 'x', Bulbs: '[[Soil]]',
      Compost: '[[Soil]]', Shade: 'x'
    })
    expect(found.notes.map(({ title }) => title)).toEqual(['Pricing', 'Garden', 'Hedging'])
  })

  it('leaves out documents, maps, values, missing notes and second copies', () => {
    const found = suggest({
      Centre: '[[Book]] [[Saved.map]] [[Missing]] [[Copy]]\n\nstatus:: Draft',
      Book: '---\nkind: document\n---\n',
      'Saved.map': '- [[Centre]]',
      Draft: 'A note with the same name as a value.',
      Original: 'One idea.',
      Copy: 'same_as:: [[Original]]'
    }, { centre: at('Centre') })
    expect(found.notes).toHaveLength(1)
    expect(found.notes[0].children).toHaveLength(1)
    expect(['Copy', 'Original']).toContain(found.notes[0].children[0].title)
  })

  it('lists 7 notes under each note and 3 levels, and more when asked', () => {
    const names = Array.from({ length: 30 }, (_, i) => `N${String(i).padStart(2, '0')}`)
    const content = {
      Centre: names.map((name) => `[[${name}]]`).join(' '),
      ...Object.fromEntries(names.map((name) => [name, 'A leaf.'])),
      N00: '[[Two]]', Two: '[[Three]]', Three: 'The end.'
    }
    const [centre] = suggest(content, { centre: at('Centre') }).notes
    expect(centre.children).toHaveLength(7)
    expect(centre.more).toBe(23)
    const deep = centre.children.find(({ title }) => title === 'N00')!
    expect(draw([deep])).toBe('N00(Two)')
    expect(deep.children[0].more).toBe(1)
    const [wider] = suggest(content, { centre: at('Centre'), more: [at('Centre'), at('Centre'), at('Two')] }).notes
    expect(wider.children).toHaveLength(21)
    expect(draw(wider.children)).toContain('N00(Two(Three))')
  })

  it('marks a note joined only by similarity, and leaves it and its branch unticked', () => {
    const found = suggest(
      { Centre: '[[Linked]]', Linked: 'x', Alike: '[[Beyond]]', Beyond: 'y', Other: 'z' },
      { centre: at('Centre') },
      [['Centre', [1, 0, 0]], ['Alike', [1, 0, 0]], ['Linked', [0, 1, 0]], ['Other', [0, 0, 1]], ['Beyond', [0, -1, 0]]]
    )
    expect(draw(found.notes)).toBe('Centre(Linked ~Alike(Beyond))')
    expect(found.notes[0].children[1]).toMatchObject({ similar: true, ticked: false, children: [{ ticked: false }] })
    expect(found.links).toEqual([])
  })

  it('starts a book from all its themes', () => {
    const themes = Array.from({ length: 9 }, (_, i) => `Theme ${i}`)
    const content = {
      Book: '---\nkind: document\n---\n',
      ...Object.fromEntries(themes.map((name) => [name, '---\nkind: theme\n---\nsource:: [[Book]]'])),
      ...Object.fromEntries(themes.map((name, i) => [`Idea ${i}`, `source:: [[Book]]\n\npart_of:: [[${name}]]`]))
    }
    const { notes } = suggest(content, { centre: at('Book') })
    expect(notes.map(({ title }) => title)).toEqual(themes)
    expect(draw(notes)).toContain('Theme 8(Idea 8)')
  })

  it('never offers a converted document, even one that a theme is the same as', () => {
    const content = {
      Book: '---\nkind: document\n---\n',
      Trade: '---\nkind: document\n---\n',
      'Trade theme': '---\nkind: theme\n---\nsource:: [[Book]]\nsame_as:: [[Trade]]',
      Dues: 'source:: [[Book]]\npart_of:: [[Trade theme]]\n\n[[Harbour]]',
      Harbour: 'x'
    }
    expect(draw(suggest(content).notes)).toBe('Dues(Harbour)')
    expect(draw(suggest(content, { centre: at('Book') }).notes)).toBe('Dues(Harbour)')
  })

  it('leaves notes under a similar note unticked, also below one the outline has', () => {
    const { notes: [centre] } = suggest(
      { Centre: '[[Linked]]', Linked: 'x', Alike: '[[Known]]', Known: '[[New]]', New: 'y', Other: 'z' },
      { centre: at('Centre'), outline: outline('- [[Known]]'), more: [at('Known')] },
      [['Centre', [1, 0, 0]], ['Alike', [1, 0, 0]], ['Linked', [0, 1, 0]], ['Other', [0, 0, 1]], ['New', [0, -1, 0]]]
    )
    expect(draw([centre])).toBe('Centre(Linked ~Alike(=Known(New)))')
    expect(centre.children[1].children[0].children[0].ticked).toBe(false)
  })

  it('offers a start for each linked cluster when a vault has few links', () => {
    expect(draw(suggest({ A: '[[B]]', B: 'x', C: '[[D]]', D: 'y', Alone: 'z' }).notes)).toBe('A(B) C(D)')
  })

  it('suggests only what an outline lacks, one link past what it has', () => {
    const content = { A: '[[B]]', B: '[[C]]', C: '[[D]]', D: 'x' }
    expect(draw(suggest(content, { outline: outline('- [[A]] my words\n  - [[B]]\n') }).notes)).toBe('=B(C)')
    const full = suggest(content, { outline: outline('- [[A]]\n- [[B]]\n- [[C]]\n- [[D]]') })
    expect(full).toMatchObject({ notes: [], more: 0, links: [] })
  })
})
