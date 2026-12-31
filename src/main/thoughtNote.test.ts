import { describe, expect, it } from 'vitest'
import { parseCitations } from '../shared/markdown/noteCitations'
import { noteParser } from '../shared/markdown/noteParser'
import { targetResolver } from '../shared/markdown/resolveTarget'
import { quoteBlock, sourceName, thoughtNote } from '../shared/markdown/thoughtNote'
import { harvest } from './harvest'
import { headerMeaning } from './headerCheck'
import { renamePlanner } from './renameLinks'

/** What the index and a rename make of a note about a passage. */

const quoteAll = (text: string): string => quoteBlock(text, 0, text.length)
/** The note as the app writes it, about `passage` in `content`. */
function noteAbout(content: string, passage: string, source = 'Book'): string {
  const from = content.indexOf(passage)
  expect(from).toBeGreaterThanOrEqual(0)
  const made = thoughtNote(content, from, from + passage.length, source)
  return `${made.header}\n\n# My thought\n\n${made.text}\n`
}
const nodes = (text: string): Set<string> => {
  const names = new Set<string>()
  noteParser.parse(text).iterate({ enter: ({ name }) => { names.add(name) } })
  return names
}

describe('quoteBlock', () => {
  it('never makes a link, a property or a block, whatever the text is', () => {
    const parts = ['[[', ']]', '[', ']', '::', ':', 'a', 'key', ' ', '    ', '\t', '\n', '\n\n', '#', '# ', '- ', '-', '1. ', '|', '---', '`', '```', '~~~',
      '*', '_', '>', '<b>', '<!--', '-->', '\\', '!', '](x)', 'https://x.org/a_b', '=', '&amp;', '+ ', '\u00a0', '\r']
    let seed = 7
    const next = (n: number): number => { seed = (seed * 48271) % 2147483647; return seed % n }
    for (let i = 0; i < 4000; i++) {
      const text = Array.from({ length: 2 + next(14) }, () => parts[next(parts.length)]).join('').replace(/\r/g, '').trim()
      if (!text) continue
      const quote = quoteAll(text)
      const bad = [...nodes(quote)].filter((kind) => /Heading|List|Code[BT]|Fenced|Table|Rule|Task|HTMLBlock|CommentBlock|Wikilink|LinkReference|Image/.test(kind))
      expect(bad, JSON.stringify(text)).toEqual([])
      expect(harvest('/v/T.md', quote).triples, JSON.stringify(text)).toEqual([])
    }
  })
})

describe('thoughtNote', () => {
  it('is an ordinary note with one link, to its source', () => {
    const note = noteAbout('[[Ada]] wrote\nstatus:: active\n# Loud', '[[Ada]] wrote\nstatus:: active\n# Loud')
    const { kind, title, triples } = harvest('/v/My thought.md', note)
    expect({ kind, title }).toEqual({ kind: 'note', title: 'My thought' })
    expect(triples).toEqual([{ subject: 'My thought', relation: 'links_to', object: 'Book' }])
    // Other programs can read the header too.
    expect(headerMeaning(note)).toMatchObject({ source: 'Book', cite: [{ quote: '[[Ada]] wrote\nstatus:: active\n# Loud' }] })
  })
})

describe('sourceName', () => {
  const root = '/v'
  const name = (path: string, others: string[] = [], file = '/v/Mine.md'): string | undefined =>
    sourceName(path, file, root, targetResolver([path, file, ...others]))

  it('says all folders, so that a later note with the same name changes nothing', () => {
    expect(name('/v/Research/Topic A/Source 1 - Page.md')).toBe('Research/Topic A/Source 1 - Page')
    expect(name('/v/a/T/Page.md', ['/v/b/T/Page.md'])).toBe('a/T/Page')
    expect(name('/v/Page.md', ['/v/x/Page.md'])).toBe('Page')
    expect(name('/v/v/Page.md')).toBe('v/Page')
    expect(name('/v/T/Page.md', ['/v/A/T/Page.md'])).toBe('T/Page')
    // The vault's own name helps only where nothing else does.
    expect(name('/v/Page.md', ['/v/A/Page.md'], '/v/A/Mine.md')).toBe('v/Page')

    const source = '/v/Work/2026/Report.md'
    const later = targetResolver([source, '/v/Mine.md', '/v/Home/2026/Report.md', '/v/Archive/Work/2026/Report.md'])
    expect(later(name(source)!, '/v/Mine.md').id).toBe(source)
  })

  it('finds none that a link or the header cannot hold', () => {
    expect(name('/v/A [draft].md')).toBeUndefined()
    expect(name('/v/Part #2.md')).toBeUndefined()
    expect(name('/v/Talk: notes.md')).toBeUndefined()
    // A folder with such a name is left out when the name alone will do.
    expect(name('/v/[old]/Page.md')).toBe('Page')
  })

  it('follows a rename of the source and of its folder', () => {
    const a = '/v/Research/Topic A/Source 1 - Page.md'
    const b = '/v/Research/Topic B/Source 1 - Page.md'
    const mine = '/v/Mine.md'
    const note = noteAbout('Some words.\n', 'Some words.', 'Topic B/Source 1 - Page')
    const after = (moves: [string, string][]): string => renamePlanner({ paths: [a, b, mine], moves: new Map(moves), root }).edit(mine, note).edit!.after
    const file = after([[b, '/v/Research/Topic B/Other.md']])
    expect(file).toContain('\nsource: Topic B/Other\n')
    expect(file).toContain('Source: [[Topic B/Other]]')
    const folder = after([[a, '/v/Research/Old/Source 1 - Page.md'], [b, '/v/Research/Topic A/Source 1 - Page.md']])
    expect(folder).toContain('\nsource: Topic A/Source 1 - Page\n')
    expect(parseCitations(folder)[0].quote).toBe('Some words.')
  })
  it('follows a rename of a source whose name is a date or a number', () => {
    const mine = '/v/Mine.md'
    const note = noteAbout('Some words.\n', 'Some words.', '2026-12-31')
    for (const to of ['Old day', '2024']) {
      const plan = renamePlanner({ paths: ['/v/2026-12-31.md', mine], moves: new Map([['/v/2026-12-31.md', `/v/${to}.md`]]), root })
      expect(plan.edit(mine, note).edit!.after).toBe(noteAbout('Some words.\n', 'Some words.', to))
    }
  })
})
