import { describe, expect, it } from 'vitest'
import { PLAIN_MAP, readNoteMap, updateMapBlock, writeNoteMap } from '@shared/noteMap'
import { targetResolver } from '@shared/markdown/resolveTarget'
import { renderForPrint } from './markdownRender'
import { keepMap, mapCardHtml, openKeptMap, type KeptMap } from './noteMap'

const root = '/v'
const file = '/v/maps/Kept.md'
const resolve = targetResolver(['/v/Ada.md', '/v/Bob.md', '/v/a/Same.md', '/v/maps/Same.md', '/v/odd [1].md', file])
const from = (target: string): string => resolve(target, file).id
const inside = (block: string): string => block.split('\n').slice(1, -1).join('\n')

describe('a kept map', () => {
  it('comes back as it was kept', () => {
    const kept = {
      focus: '/v/Ada.md', depth: 2, layout: 'elk' as const, showSources: true, showRelated: false, cap: 400,
      expanded: new Set(['/v/Bob.md']), hiddenRels: new Set(['cites', '~related', 'same_name']),
      hiddenNodes: new Set(['/v/a/Same.md', '/v/maps/Same.md', 'ghost:Not yet', 'value:12, 3']), hiddenFolders: new Set(['(root)']),
      dragged: new Map([['/v/Bob.md', { x: 410, y: 250.5 }]]), pinned: new Map([['/v/Ada.md', { x: 400, y: 300 }]])
    }
    const { map, lost } = keepMap(kept, { file, root, resolve })!
    expect(lost).toBe(0)
    const block = writeNoteMap(map)!
    expect(block).toContain('hide links: cites, ✨ related, same_name\nhide notes: [[a/Same]], [[Same]], [[Not yet]], "12, 3"\n')
    expect(block).toContain('place: [[Bob]] 10, -49.5\npin: [[Ada]] 0, 0\n')
    // `show` says nothing on the map of one note.
    expect(openKeptMap(readNoteMap(inside(block)), from)).toEqual({ ...kept, cap: 200 })
  })

  it('counts what no link can name, and keeps the names a block already uses', () => {
    const was = readNoteMap('note: [[/Ada|her]]\nplace: [[v/Bob]] 1, 1\nplace: [[Gone]] 2, 2')
    const now = openKeptMap(was, from)
    const { map, lost } = keepMap({ ...now, hiddenNodes: new Set(['/v/odd [1].md']) }, { file, root, resolve, was })!
    expect(lost).toBe(1)
    expect(map).toMatchObject({ note: '[[/Ada|her]]', placed: [{ name: '[[v/Bob]]' }, { name: '[[Gone]]' }], hideNotes: [] })
  })
})

describe('an update', () => {
  const update = (note: string, change: (now: KeptMap) => KeptMap): string => {
    const was = readNoteMap(inside(note))
    const { map } = keepMap(change(openKeptMap(was, from)), { file, root, resolve, was })!
    const done = updateMapBlock(note, { note, at: 0 }, map)
    return typeof done === 'string' ? done : done.content
  }

  it('leaves each name as it is on its own line', () => {
    const lines = [
      'note: [[Ada#Life]]', 'expand: [[Bob]], [[Bob|Bobby]]', 'hide links: "cites"', 'hide notes: [[Ada|her]]', 'hide folders: "Old"',
      'place: [[Bob#A]] 1, 1', 'place: [[Bob#B]] 2, 2', 'pin: [[Ada#Work]] 10, 20'
    ]
    const note = ['```map', ...lines, '```'].join('\n')
    expect(update(note, (now) => ({ ...now, layout: 'tree' }))).toBe(note.replace(/```$/, 'layout: tree\n```'))
    expect(update(note, (now) => ({ ...now, dragged: new Map([['/v/Bob.md', { x: 405, y: 305 }]]) })))
      .toBe(note.replace('[[Bob#A]] 1, 1', '[[Bob#A]] 5, 5'))
    // A pin takes the name from the place it had, and a note that is shown again goes from every line.
    expect(update(note, (now) => ({
      ...now, dragged: new Map(), pinned: new Map([...now.pinned, ['/v/Bob.md', { x: 400, y: 300 }]]), hiddenNodes: new Set()
    }))).toBe(['```map', ...lines.slice(0, 3), lines[4], lines[7], 'pin: [[Bob#B]] 0, 0', '```'].join('\n'))
  })

  it('leaves lines that say nothing on the map as it is', () => {
    const note = '```map\nnote: [[Ada]]\nshow: 400\nplace: [[Bob#A]] 1, 2\npin: [[Bob#B]] 10, 20\n```'
    expect(update(note, (now) => now)).toBe(note)
    const whole = '```map\ndepth: 3\nlayout: tree\n```'
    expect(update(whole, (now) => now)).toBe(whole)
  })

  it('names a note by another line only when no path can', () => {
    const named = targetResolver(['/v/odd [1].md', file], [{ alias: 'Odd', path: '/v/odd [1].md' }])
    const was = readNoteMap('note: [[Odd]]')
    const now = openKeptMap(was, (target) => named(target, file).id)
    expect(keepMap({ ...now, hiddenNodes: new Set(['/v/odd [1].md']) }, { file, root, resolve: named, was }))
      .toMatchObject({ map: { hideNotes: ['[[Odd]]'] }, lost: 0 })
  })

  it('keeps the relationships `same name` and `same_name` apart', () => {
    for (const rel of ['same name', 'same_name', '~related']) {
      const { map } = keepMap({ ...openKeptMap(PLAIN_MAP, from), hiddenRels: new Set([rel]) }, { file, root, resolve })!
      expect([...openKeptMap(readNoteMap(inside(writeNoteMap(map)!)), from).hiddenRels]).toEqual([rel])
    }
  })
})

describe('a note that is gone', () => {
  it('is not expanded, and stays in the block', () => {
    const was = readNoteMap('expand: [[Gone]], [[Bob]]')
    const opened = openKeptMap(was, from)
    expect([...opened.expanded]).toEqual(['/v/Bob.md'])
    expect(keepMap(opened, { file, root, resolve, was })!.map.expand).toEqual(['[[Gone]]', '[[Bob]]'])
  })

  it('makes no map of the whole vault from a middle note that no link can name', () => {
    expect(keepMap({ ...openKeptMap(PLAIN_MAP, from), focus: '/v/odd [1].md' }, { file, root, resolve })).toBeNull()
  })
})

describe('mapCardHtml', () => {
  it('says what the map holds, which notes are gone and which lines it cannot read', () => {
    const html = mapCardHtml(readNoteMap(
      'note: [[people/<Ada>]]\nlayout: radial\nhide links: cites\nhide notes: [[Bob]], [[Gone]]\nplace: [[Gone]] 1, 1\nzoom: <3>'), (target) =>
      target === 'Gone' ? 'ghost:Gone' : '/v/x.md')
    expect(html).toContain('Map of &lt;Ada&gt;')
    expect(html).toContain('Depth 1 · Radial layout · hidden link types: cites · 2 notes hidden · 1 note moved')
    expect(html).toContain('No note has this name: Gone<')
    expect(html).toContain('<code>zoom: &lt;3&gt;</code>')
    expect(html).toContain('Open map')
  })

  it('offers no map when its middle note is gone', () => {
    const html = mapCardHtml(readNoteMap('note: [[Gone]]'), (target) => `ghost:${target}`)
    expect(html).toContain('no note is called Gone')
    expect(html).not.toContain('<button')
  })

  it('names only the first of many missing notes', () => {
    const text = Array.from({ length: 12 }, (_, i) => `place: [[N${i}]] 1, 1`).join('\n')
    expect(mapCardHtml(readNoteMap(text), (target) => `ghost:${target}`)).toContain('N9 and 2 more')
  })
})

describe('a map on paper', () => {
  const print = (note: string): Promise<string> => renderForPrint(note, file, async () => [])

  it('is one plain line, also in a quote', async () => {
    expect(await print('A\n\n> ```map\n> note: [[Ada]]\n> pin: [[Ada]] 0, 0\n> ```\n'))
      .toBe('<p>A</p>\n<blockquote>\n<p class="note-map-line">Map of Ada. Depth 1 · Force layout · 1 note pinned.</p>\n</blockquote>\n')
    expect(await print('A\r\n\r\n```map\r\n```\r\n')).toContain('Map of the whole vault. Force layout.')
  })

  it.each(['- ```map\n  layout: tree\n  ```', '```map\nlayout: tree', '---\nx: |\n  ```map\n  ```\n---\nText'])(
    'stays as it is where the screen shows no card: %j', async (note) => {
      expect(await print(note)).not.toContain('Map of')
    })

  it('says the same as the card', () => {
    expect(mapCardHtml({ ...PLAIN_MAP, unread: [], links: [], show: 400 }, from)).toContain('Force layout · up to 400 notes')
  })
})
