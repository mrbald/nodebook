import { parser } from '@lezer/markdown'
import { describe, expect, it } from 'vitest'
import { listBlockText, readNoteList } from './noteList'

describe('readNoteList', () => {
  it('reads conditions, columns and sort, in any order', () => {
    expect(readNoteList('sort: year down\n\nstatus:: active\r\n  author:: [[Ada|her]]\nCOLUMNS: author , date of birth\n')).toEqual({
      conditions: [
        { property: 'status', value: { text: 'active', plain: true } },
        { property: 'author', value: { text: 'Ada' } }
      ],
      columns: ['author', 'date of birth'],
      sort: { property: 'year', down: true },
      unread: [],
      links: [{ from: 45, to: 56 }]
    })
  })

  it('leaves a link in inline code out of the links', () => {
    expect(readNoteList('  see:: `[[Ada]]` and [[Bob]]').links).toEqual([{ from: 22, to: 29 }])
  })

  it('takes two colons as a property, whatever its name', () => {
    expect(readNoteList('sort:: high\ncolumns:: 3')).toMatchObject({
      conditions: [{ property: 'sort' }, { property: 'columns' }], columns: [], sort: null, unread: []
    })
  })

  it.each([
    'status: active', 'status', 'limit: 5', 'columns:', 'columns: ,', 'sort:', 'sort: year, title', 'columns: [[Ada]]',
    'std::vector', '- status:: active', 'author:: [[Ada]], [[Bob]]'
  ])('names %j as a line it could not read, and keeps the rest', (line) => {
    expect(readNoteList(`mood:: calm\n  ${line}  `)).toEqual({
      conditions: [{ property: 'mood', value: { text: 'calm', plain: true } }],
      columns: [], sort: null, unread: [line], links: []
    })
  })

  it('names a second columns or sort line instead of choosing one', () => {
    expect(readNoteList('columns: a\ncolumns: b\nsort: a\nsort: b')).toMatchObject({
      columns: ['a'], sort: { property: 'a', down: false }, unread: ['columns: b', 'sort: b']
    })
  })
})

describe('listBlockText', () => {
  const read = (note: string): ReturnType<typeof listBlockText> => {
    let found: ReturnType<typeof listBlockText> = null
    parser.parse(note).iterate({
      enter: (node) => { if (node.name === 'FencedCode') found = listBlockText(node.node, (from, to) => note.slice(from, to)) }
    })
    return found
  }

  it.each([
    ['plain', 'Text\n\n```list\na:: 1\n\nb:: 2\n```\n'],
    ['quoted', '> ```list\n> a:: 1\n>\n> b:: 2\n> ```\n'],
    ['in a list', '- one\n\n  ~~~ list\n  a:: 1\n\n  b:: 2\n  ~~~\n']
  ])('keeps the places of a %s block', (_name, note) => {
    const { from, text } = read(note)!
    expect(text.split('\n').map((line) => line.trim())).toEqual(['a:: 1', '', 'b:: 2'])
    for (const words of ['a:: 1', 'b:: 2']) expect(from + text.indexOf(words)).toBe(note.indexOf(words))
  })

  it('reads an empty block, and leaves other and unfinished blocks alone', () => {
    expect(read('```list\n```')?.text).toBe('')
    for (const note of ['```\na:: 1\n```', '```lists\na:: 1\n```', '```js list\na:: 1\n```', '```list\na:: 1\n\n# More']) {
      expect(read(note)).toBeNull()
    }
  })
})
