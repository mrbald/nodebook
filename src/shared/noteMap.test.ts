import { describe, expect, it } from 'vitest'
import {
  findMapBlocks, mapSource, PLAIN_MAP, readName, readNoteMap, updateMapBlock, writeName, writeNoteMap, type MapSource, type NoteMap
} from './noteMap'

const map = (part: Partial<NoteMap>): NoteMap => ({ ...PLAIN_MAP, ...part })
const inside = (block: string): string => block.split('\n').slice(1, -1).join('\n')

const FULL = map({
  note: '[[Ada Lovelace]]', depth: 2, layout: 'elk', source: true, related: false,
  expand: ['[[Charles Babbage]]'], hideLinks: ['cites', '✨ related'], hideNotes: ['[[Mary]]', 'draft'],
  hideFolders: ['Archive', '"Old, very"'],
  placed: [{ name: '[[Grace Hopper]]', x: 120, y: -40.5 }, { name: '"1, 2"', x: 0, y: 3 }],
  pinned: [{ name: '[[Ada Lovelace]]', x: 0, y: 0 }]
})
const FULL_TEXT = `\`\`\`map
note: [[Ada Lovelace]]
depth: 2
layout: routed
source: on
related: off
expand: [[Charles Babbage]]
hide links: cites, ✨ related
hide notes: [[Mary]], draft
hide folders: Archive, "Old, very"
place: [[Grace Hopper]] 120, -40.5
place: "1, 2" 0, 3
pin: [[Ada Lovelace]] 0, 0
\`\`\``

describe('a map block', () => {
  it('is written with only what differs from a plain map, and reads back the same', () => {
    expect(writeNoteMap(FULL)).toBe(FULL_TEXT)
    expect(readNoteMap(inside(FULL_TEXT))).toMatchObject({ ...FULL, unread: [] })
    expect(writeNoteMap(PLAIN_MAP)).toBe('```map\n```')
    expect(readNoteMap('')).toEqual({ ...PLAIN_MAP, unread: [], links: [] })
    expect(writeNoteMap(map({ show: 400, depth: 3 }))).toBe('```map\nshow: 400\n```')
    expect(readNoteMap('show: 400').show).toBe(400)
  })

  it('reads what a person writes', () => {
    const text = '  NOTE: [[people/Ada|her]]\r\n\r\nHide  links : cites ,links_to\nhide links: knows\nlayout: Radial\npin:[[Bob]] 1,-2'
    expect(readNoteMap(text)).toMatchObject({
      note: '[[people/Ada|her]]', layout: 'radial', hideLinks: ['cites', 'links_to', 'knows'],
      pinned: [{ name: '[[Bob]]', x: 1, y: -2 }], unread: []
    })
    expect(readNoteMap(text).links.map(({ from, to }) => text.slice(from, to))).toEqual(['[[people/Ada|her]]', '[[Bob]]'])
  })

  it.each([
    'zoom: 3', 'note: Ada', 'note: [[Ada]], [[Bob]]', 'note: [[#Part]]', 'depth: 4', 'layout: star', 'source: maybe', 'show: 0',
    'expand: Ada', 'hide links: [[cites]]', 'hide notes:', 'hide notes: a,, b', 'place: [[Ada]]', 'place: 1, 2', 'place: [[Ada]] 1',
    'note:: [[Ada]]', '- note: [[Ada]]', 'note: \\[[Ada]]', 'hide notes: `a, [[Ada]], b`'
  ])('names %j as a line it could not read, and keeps the rest', (line) => {
    expect(readNoteMap(`layout: tree\n ${line} `)).toEqual({ ...map({ layout: 'tree' }), unread: [line], links: [] })
  })

  it('holds to the first of two lines about one thing', () => {
    expect(readNoteMap('depth: 2\ndepth: 3\nplace: [[A]] 1, 1\nplace: [[A]] 2, 2\npin: [[A]] 3, 3')).toMatchObject({
      depth: 2, placed: [{ x: 1 }], pinned: [{ x: 3 }], unread: ['depth: 3', 'place: [[A]] 2, 2']
    })
  })

  it.each(['Archive', 'a, b', 'say "x"', ' edge ', '[[x]]', '[x', '✨ related', '1, 2'])('writes the words %j so that they read back', (words) => {
    const name = writeName(words)!
    expect(readName(name)).toEqual({ words })
    expect(readNoteMap(`hide folders: ${name}, z\nplace: ${name} 1, 2`)).toMatchObject({
      hideFolders: [name, 'z'], placed: [{ name, x: 1, y: 2 }], unread: [], links: []
    })
  })

  it('has no way to write words with a line break', () => {
    expect(writeName('a\nb')).toBeNull()
    expect(readName('[[a/Ada#Life|her]]')).toEqual({ link: 'a/Ada' })
  })
})

describe('findMapBlocks', () => {
  it('finds the blocks a note shows as cards, with every place kept', () => {
    const note = '---\nx: 1\n---\nText\n\n> ~~~ map\n> layout: tree\n>\n> depth: 2\n> ~~~\n\n- a\n\n  ```map\n  layout: radial\n  ```\n'
    const blocks = findMapBlocks(note)
    expect(blocks.map(({ inside: { text } }) => readNoteMap(text).layout)).toEqual(['tree', 'radial'])
    for (const { inside: { from, text } } of blocks) {
      expect(from + text.indexOf('layout')).toBe(note.indexOf('layout', from))
      expect(note[from - 1]).toBe('\n')
    }
  })

  it.each([
    ['another language', '```mapping\nlayout: tree\n```'], ['no closing marks', '```map\nlayout: tree\n'],
    ['a bullet on its line', '- ```map\n  layout: tree\n  ```'], ['the header', '---\nx: |\n  ```map\n  layout: tree\n  ```\n---\n']
  ])('leaves out one with %s', (_name, note) => {
    expect(findMapBlocks(note)).toEqual([])
  })
})

describe('updateMapBlock', () => {
  const sourceOf = (note: string, at = 0): MapSource =>
    mapSource(findMapBlocks(note).map(({ from, to }) => note.slice(from, to)), at)
  const update = (note: string, change: (now: NoteMap) => NoteMap, at = 0): string | undefined => {
    const now = readNoteMap(findMapBlocks(note)[at].inside.text)
    return updateMapBlock(note, sourceOf(note, at), change(now))?.content
  }

  it('changes only the lines that say something else', () => {
    const note = [
      'Before  ', '```map', 'zoom: 3', 'LAYOUT:  Radial', '', 'hide links: cites, knows', 'hide links:  links_to',
      'place: [[A]] 1.00, 2', 'place: [[B]] 5, 5', '  place: [[C]] 7, 7', '```', 'After', ''
    ].join('\n')
    expect(update(note, (now) => now)).toBe(note)
    expect(update(note, (now) => ({
      ...now, depth: 2, note: '[[A]]', hideLinks: ['cites', 'links_to', 'x'], placed: [now.placed[0], { ...now.placed[2], x: 8.04 }],
      pinned: [{ name: '[[B]]', x: 5, y: 5 }]
    }))).toBe([
      'Before  ', '```map', 'zoom: 3', 'LAYOUT:  Radial', '', 'hide links: cites, x', 'hide links:  links_to',
      'place: [[A]] 1.00, 2', '  place: [[C]] 8, 7', 'note: [[A]]', 'depth: 2', 'pin: [[B]] 5, 5', '```', 'After', ''
    ].join('\n'))
  })

  it('keeps quote marks, indents and Windows line endings', () => {
    const note = '> a\r\n>\r\n> ```map\r\n> layout: tree\r\n> ```\r\n> b\n'
    expect(update(note, (now) => ({ ...now, layout: 'radial', source: true })))
      .toBe('> a\r\n>\r\n> ```map\r\n> layout: radial\r\n> source: on\r\n> ```\r\n> b\n')
    expect(update('- a\n\n  ```map\n  ```\n  b', (now) => ({ ...now, layout: 'tree' }))).toBe('- a\n\n  ```map\n  layout: tree\n  ```\n  b')
  })

  it('leaves a block alone when a line in it ends with only a carriage return', () => {
    expect(update('```map\rlayout: tree\r```\r', (now) => ({ ...now, layout: 'radial' }))).toBeUndefined()
    // Elsewhere in the note it does no harm.
    expect(update('a\r\n```map\nlayout: tree\n```\rb', (now) => ({ ...now, layout: 'radial' })))
      .toBe('a\r\n```map\nlayout: radial\n```\rb')
  })

  it('empties a block that is a plain map again', () => {
    expect(update('```map\nlayout: tree\n```', () => PLAIN_MAP)).toBe('```map\n```')
  })

  it('tells two blocks with the same text apart, and can update again', () => {
    const note = '```map\nlayout: tree\n```\n\n```map\nlayout: tree\n```\n'
    const once = updateMapBlock(note, sourceOf(note, 1), map({ layout: 'radial' }))!
    expect(once.content).toBe('```map\nlayout: tree\n```\n\n```map\nlayout: radial\n```\n')
    expect(updateMapBlock(once.content, once.source, map({ layout: 'blocks' }))!.content)
      .toBe('```map\nlayout: tree\n```\n\n```map\nlayout: blocks\n```\n')
  })

  it('refuses when the note no longer has the block as it was', () => {
    const note = '```map\nlayout: tree\n```\n'
    const source = sourceOf(note)
    expect(updateMapBlock(note.replace('tree', 'radial'), source, PLAIN_MAP)).toBeNull()
    expect(updateMapBlock(`${note}\n${note}`, source, PLAIN_MAP)).toBeNull()
    expect(updateMapBlock('Gone', source, PLAIN_MAP)).toBeNull()
    expect(updateMapBlock(`New text\n\n${note}`, source, PLAIN_MAP)?.content).toBe('New text\n\n```map\n```\n')
  })

  it('stays small and quick with 300 moved notes', () => {
    const placed = Array.from({ length: 300 }, (_, i) => ({ name: `[[Some note with a name ${i}]]`, x: i * 1.3, y: -i * 2.7 }))
    const block = writeNoteMap(map({ placed }))
    expect(block.length).toBeLessThan(20_000)
    expect(readNoteMap(inside(block)).placed).toHaveLength(300)
  })
})
