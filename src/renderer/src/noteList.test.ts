import { describe, expect, it, vi } from 'vitest'
import { readNoteList } from '@shared/noteList'
import type { ColumnValue, NoteQueryRow } from '@shared/properties'
import { renderForPrint } from './markdownRender'
import { targetResolver } from '@shared/markdown/resolveTarget'
import { listHtml, listQuery, searchFor, sortRows, type ListAnswer } from './noteList'

const plain = (text: string): ColumnValue => ({ text, plain: true })
const row = (title: string, ...columns: ColumnValue[][]): NoteQueryRow => ({ path: `/v/${title}.md`, title, matches: [], columns })
/** The names of notes with these values, in order. A note is named after its value. */
const order = (values: string[], down = false): string[] =>
  sortRows(values.map((value) => row(value || '(none)', value ? [plain(value)] : [])), { property: 'x', down }).map(({ title }) => title)

describe('sortRows', () => {
  it.each([
    ['numbers by size', ['10', '9', '-1', '2.5', '1e3'], ['-1', '2.5', '9', '10', '1e3']],
    ['dates by date', ['2024-10-01', '2024-09-30T23:10', '2024-09-30', '2023-12'], ['2023-12', '2024-09-30', '2024-09-30T23:10', '2024-10-01']],
    ['other text as note names', ['Part 10', 'part 9', 'Éa', 'Eb'], ['Éa', 'Eb', 'part 9', 'Part 10']],
    ['numbers, then dates, then text', ['b', '2024-01-01', '7'], ['7', '2024-01-01', 'b']]
  ])('sorts %s, both ways, with empty cells last', (_name, values, sorted) => {
    expect(order(['', ...values])).toEqual([...sorted, '(none)'])
    expect(order(['', ...values], true)).toEqual([...[...sorted].reverse(), '(none)'])
  })

  it('puts equal rows, and a list without a sort, in order of note name', () => {
    const rows = ['Note 10', 'Note 2', 'Ada'].map((title) => row(title, [plain('1')]))
    for (const sort of [null, { property: 'x', down: false }, { property: 'x', down: true }]) {
      expect(sortRows(rows, sort).map(({ title }) => title)).toEqual(['Ada', 'Note 2', 'Note 10'])
    }
  })
})

describe('listHtml', () => {
  const list = readNoteList('a:: 1\ncolumns: b')

  it('never reads a value or a name as HTML', () => {
    const nasty = '<img src=x onerror=alert(1)>"&'
    const html = listHtml(readNoteList(`a:: 1\ncolumns: ${nasty}\n${nasty}`), [
      row(nasty, [plain(nasty), { text: nasty }, { text: nasty, path: `/v/${nasty}.md` }])
    ])
    expect(html).not.toMatch(/<img|"&(?!\w+;)/)
    expect(html.match(/&lt;img src=x/g)!.length).toBeGreaterThan(6)
  })

  it('shows the first 500 after sorting, and says how many there are', () => {
    const rows = Array.from({ length: 501 }, (_, i) => row(`N${i}`, [], [plain(String(i))]))
    const html = listHtml(readNoteList('a:: 1\ncolumns: b\nsort: c down'), rows)
    expect(html.match(/<tr>/g)).toHaveLength(501)
    expect(html).toContain('>N500<')
    expect(html).not.toContain('>N0<')
    expect(html).toContain('Showing the first 500 of 501 notes.')
    expect(listHtml(list, rows.slice(1))).not.toContain('Showing')
  })

  it('shows only a message when no condition can be read', () => {
    const none = readNoteList('status: active')
    expect(listQuery(none, '/v/A.md')).toBeNull()
    const html = listHtml(none, [row('Ada', [])])
    expect(html).not.toContain('<table>')
    expect(html).toContain('This list cannot read this line: <code>status: active</code>')
  })
})

describe('searchFor', () => {
  const resolve = targetResolver(['/v/Ada.md', '/v/b/Ada.md', '/v/c/Eve.md', '/v/b/List.md', '/v/c/List.md'])
  const kept = (search: string, file: string): string => searchFor(search, file, '/v', resolve)
  it('keeps the note a link means', () => {
    expect(kept('author:: [[Ada]]', '/v/b/List.md')).toBe('author:: [[v/Ada]]')
    expect(kept('author:: [[ Ada#Life|her ]]', '/v/b/List.md')).toBe('author:: [[ v/Ada#Life|her ]]')
  })
  it('changes nothing else', () => {
    for (const search of ['status:: assigned to [[Ada]]', 'author:: [[Eve]]', 'author:: [[Nobody]]', 'author:: Ada', 'author::', 'x:: `[[Ada]]`']) {
      expect(kept(search, '/v/b/List.md')).toBe(search)
    }
    expect(kept('author:: [[Ada]]', '/v/c/List.md')).toBe('author:: [[Ada]]')
  })
})

describe('renderForPrint', () => {
  const answer: ListAnswer = [row('Ada', [plain('1815')])]
  const print = (note: string, ask = async (): Promise<ListAnswer> => answer): Promise<string> => renderForPrint(note, '/v/A.md', ask)

  it('prints lists, and asks the same question once', async () => {
    const ask = vi.fn(async () => answer)
    const html = await print('```list\na:: 1\n```\n\n> ```list\n> a:: 1\n> ```\n\n- x\n\n  ```list\n  b:: 1\n  ```', ask)
    expect(html.match(/<table>/g)).toHaveLength(3)
    expect(ask).toHaveBeenCalledTimes(2)
    expect(ask).toHaveBeenCalledWith({ conditions: [{ property: 'a', value: plain('1') }], columns: [], from: '/v/A.md' })
  })

  it('prints only the lists that the screen shows', async () => {
    const ask = vi.fn(async () => answer)
    const header = '---\nexample: |\n  ```list\n  a:: 1\n  ```\n---\n'
    expect(await print(`${header}Text`, ask)).toBe('<p>Text</p>\n')
    expect(await print('- ```list\n  a:: 1\n  ```', ask)).toContain('<pre>')
    await print('<!--\n```list\na:: 1\n```\n-->', ask)
    await print('<div>\n```list\na:: 1\n```\n</div>', ask)
    expect(ask).not.toHaveBeenCalled()
    expect(await print(`${header}\n\`\`\`list\na:: 1\n\`\`\``, ask)).toContain('<table>')
    expect(await print('---\n\nNot a header\n\n---')).toContain('Not a header')
  })

  it('never prints what a card hides, even where the two parsers disagree', async () => {
    const ask = vi.fn(async () => answer)
    const map = '```map\nhide notes: [[Secret]]\n```'
    const odd = await print(`<!--\n\`\`\`\n-->\n\n${map}\n\n\`\`\`list\na:: 1\n\`\`\`\n`, ask)
    expect(odd).not.toContain('Secret')
    expect(odd).not.toMatch(/block\w*\d/)
    expect(await print(map)).toContain('1 note hidden')
    // A quoted block keeps its place, and the text around it stays.
    const quoted = await print('> before\n>\n> ~~~list extra\n> a:: 1\n>\n> ~~~\n> after block1', ask)
    expect(quoted).toMatch(/<blockquote>\s*<p>before<\/p>[^]*<table>[^]*<p>after block1<\/p>\s*<\/blockquote>/)
  })

  it('keeps the names of the notes in a list, whatever they are', async () => {
    const list = '```list\na:: 1\n```'
    const html = await print(list, async () => [row('block0', [plain('block0 <!--block0-->')])])
    expect(html).toContain('block0')
    expect(html).not.toMatch(/>(?:map|list)</)
  })

  it('says when a list could not be read', async () => {
    expect(await print('```list\na:: 1\n```', async () => 'failed')).toContain('This list could not be read.')
  })

  it.each(['```list\na:: 1', '```list\na:: 1\n', '```list\n\n\n', '```list', '```\na:: 1\n```', '```lists\na:: 1\n```'])(
    'leaves %j as code', async (note) => {
      expect(await print(note)).toMatch(/^<pre>/)
    })

  it.each(['```list\na:: 1\n```', '```list\n\n```\n', '```list\n```\n\nMore'])('reads %j as a list', async (note) => {
    expect(await print(note)).not.toContain('<pre>')
  })
})
