import { describe, expect, it } from 'vitest'
import {
  findMapBlocks, PLAIN_MAP, readName, readNoteMap, updateMapBlock, writeName, writeNoteMap, type MapSource, type NoteMap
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

  it('has a list of any length', () => {
    const names = Array.from({ length: 130_000 }, (_, i) => `n${i}`)
    const text = `hide notes: ${names.join(', ')}`
    expect(readNoteMap(text).hideNotes).toHaveLength(130_000)
    expect(writeNoteMap(map({ hideNotes: names }))).toBe(`\`\`\`map\n${text}\n\`\`\``)
  })

  it('is not written when it would read back as another map', () => {
    // The two backticks make a line of code, where a link is not a link.
    expect(writeNoteMap(map({ hideNotes: ['`a', '[[Ada]]', 'b`'] }))).toBeNull()
    expect(writeNoteMap(map({ pinned: [{ name: '[[Ada]]', x: 1e8, y: 0 }] }))).toBeNull()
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
  /** The note after the update, or why there was none. */
  const updated = (content: string, source: MapSource, next: NoteMap): string => {
    const done = updateMapBlock(content, source, next)
    return typeof done === 'string' ? done : done.content
  }
  const update = (note: string, change: (now: NoteMap) => NoteMap, at = 0): string =>
    updated(note, { note, at }, change(readNoteMap(findMapBlocks(note)[at].inside.text)))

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
    expect(update('```map\rlayout: tree\r```\r', (now) => ({ ...now, layout: 'radial' }))).toBe('unfit')
    // Elsewhere in the note it does no harm.
    expect(update('a\r\n```map\nlayout: tree\n```\rb', (now) => ({ ...now, layout: 'radial' })))
      .toBe('a\r\n```map\nlayout: radial\n```\rb')
  })

  it('empties a block that is a plain map again', () => {
    expect(update('```map\nlayout: tree\n```', () => PLAIN_MAP)).toBe('```map\n```')
  })

  it('tells two blocks with the same text apart, and can update again', () => {
    const note = '```map\nlayout: tree\n```\n\n```map\nlayout: tree\n```\n'
    const once = updateMapBlock(note, { note, at: 1 }, map({ layout: 'radial' }))
    if (typeof once === 'string') throw new Error(once)
    expect(once.content).toBe('```map\nlayout: tree\n```\n\n```map\nlayout: radial\n```\n')
    expect(updated(once.content, once.source, map({ layout: 'blocks' })))
      .toBe('```map\nlayout: tree\n```\n\n```map\nlayout: blocks\n```\n')
  })

  it('refuses when the note no longer has the maps it had', () => {
    const note = '```map\nlayout: tree\n```\n'
    const source = { note, at: 0 }
    expect(updated(note.replace('tree', 'radial'), source, PLAIN_MAP)).toBe('changed')
    expect(updated(`${note}\n${note}`, source, PLAIN_MAP)).toBe('changed')
    expect(updated('Gone', source, PLAIN_MAP)).toBe('changed')
    expect(updated(`New text\n\n${note}`, source, PLAIN_MAP)).toBe('New text\n\n```map\n```\n')
    expect(updated(note.replaceAll('\n', '\r\n'), source, PLAIN_MAP)).toBe('```map\r\n```\r\n')
  })

  it('never takes another map for the one that was opened', () => {
    const maps = (a: string, b: string): string => `# A\n\n\`\`\`map\nlayout: ${a}\n\`\`\`\n\n# B\n\n\`\`\`map\nlayout: ${b}\n\`\`\`\n`
    // The second map now has the text that the opened one had.
    expect(updated(maps('force', 'tree'), { note: maps('tree', 'radial'), at: 0 }, map({ layout: 'groups' }))).toBe('changed')
    // Two that look the same can trade places, which only the rest of the note shows.
    const twins = maps('tree', 'tree')
    expect(updated(twins.replace('# A', '# C'), { note: twins, at: 0 }, map({ layout: 'groups' }))).toBe('changed')
  })

  it('is not sure of a map whose twin is out of sight', () => {
    const block = '```map\nlayout: tree\n```'
    const note = `# A\n\n${block}\n\n# B\n\n<!--\n${block}\n-->\n`
    const swapped = `# A\n\n<!--\n${block}\n-->\n\n# B\n\n${block}\n`
    expect(updated(swapped, { note, at: 0 }, map({ layout: 'groups' }))).toBe('changed')
  })

  it('does not get slow below a very long line, such as a picture in the text', () => {
    const picture = `![](data:image/png;base64,${'A'.repeat(1_000_000)})\n\n`
    const started = performance.now()
    expect(update(`${picture}> \`\`\`map\n> layout: tree\n> \`\`\`\n`, (now) => ({ ...now, source: true })))
      .toBe(`${picture}> \`\`\`map\n> layout: tree\n> source: on\n> \`\`\`\n`)
    expect(performance.now() - started).toBeLessThan(3000)
  })

  it('takes nothing from the line above, however that line ends', () => {
    expect(update('# Earlier\r~~~map\nlayout: tree\n~~~\n', (now) => ({ ...now, related: false })))
      .toBe('# Earlier\r~~~map\nlayout: tree\nrelated: off\n~~~\n')
  })

  it('leaves every copy of a name, and a line that says what a plain map does', () => {
    const note = '```map\nlayout: force\nhide links: a, "a", a\nhide links: a\n```'
    expect(update(note, (now) => ({ ...now, related: false }))).toBe(note.replace(/```$/, 'related: off\n```'))
  })

  it('does not let a second line about one thing take over', () => {
    expect(update('```map\nlayout: tree\nlayout: blocks\n```', (now) => ({ ...now, layout: 'force' })))
      .toBe('```map\nlayout: force\nlayout: blocks\n```')
    // Without its first line, the block would be a map of Bob, or show Ada where she was not.
    expect(update('```map\nnote: [[Ada]]\nnote: [[Bob]]\n```', (now) => ({ ...now, note: null }))).toBe('unfit')
    expect(update('```map\nplace: [[Ada]] 1, 1\nplace: [[Ada]] 2, 2\n```', (now) => ({ ...now, placed: [] }))).toBe('unfit')
  })

  it('stays small and quick with 300 moved notes', () => {
    const placed = Array.from({ length: 300 }, (_, i) => ({ name: `[[Some note with a name ${i}]]`, x: i * 1.3, y: -i * 2.7 }))
    const block = writeNoteMap(map({ placed }))!
    expect(block.length).toBeLessThan(20_000)
    expect(readNoteMap(inside(block)).placed).toHaveLength(300)
  })
})
