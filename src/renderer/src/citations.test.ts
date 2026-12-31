import { describe, it, expect } from 'vitest'
import {
  editorSpan,
  parseCitations,
  parseDocumentNote,
  passageProblem,
  resolveCitationSpan,
  resolveAskPassage,
  type NoteCitation
} from './citations'

const note = `---
kind: claim
source: Federalist Papers.md
cite:
  - chunk: 10
    span: 100-130
  - chunk: 12
    span: 200-240
---
# Extended republic

source:: [[Federalist Papers]]

A large republic dilutes faction.
`

describe('parseCitations', () => {
  it('reads source + each cite span from the frontmatter (legacy — no quote)', () => {
    expect(parseCitations(note)).toEqual([
      { source: 'Federalist Papers', chunk: 10, start: 100, end: 130 },
      { source: 'Federalist Papers', chunk: 12, start: 200, end: 240 }
    ])
  })

  it('returns nothing for a note without frontmatter or cites', () => {
    expect(parseCitations('# Plain note\n\nno frontmatter')).toEqual([])
    expect(parseCitations('---\nkind: note\n---\n# x')).toEqual([])
  })

  it('ignores a zero/negative span and strips the .md from the source', () => {
    const bad = '---\nsource: Book.md\ncite:\n  - chunk: 1\n    span: 50-50\n---\n'
    expect(parseCitations(bad)).toEqual([])
  })

  it('keeps a comma-containing source title whole (one run = one document)', () => {
    const commaTitle =
      '---\nsource: Options, Futures, and Other Derivatives Solutions Manual — Hull J\n' +
      'cite:\n  - chunk: 1\n    span: 10-30\n---\n'
    expect(parseCitations(commaTitle)[0].source).toBe(
      'Options, Futures, and Other Derivatives Solutions Manual — Hull J'
    )
  })

  it('parses the quote field when present, JSON-unescaping it', () => {
    const withQuote =
      '---\nsource: Book.md\ncite:\n  - chunk: 1\n    span: 10-30\n' +
      '    quote: "He said \\"no\\"\\nand left."\n---\n'
    expect(parseCitations(withQuote)).toEqual([
      { source: 'Book', chunk: 1, start: 10, end: 30, quote: 'He said "no"\nand left.' }
    ])
  })

  it('reads where the quote is, when the run recorded it', () => {
    const withWhere =
      '---\nkind: claim\nsource: Book\ncite:\n  - chunk: 1\n    span: 5-9\n' +
      '    where: "Page 42"\n    quote: "text"\n---\n# x'
    expect(parseCitations(withWhere)[0]).toEqual({
      source: 'Book',
      chunk: 1,
      start: 5,
      end: 9,
      quote: 'text',
      where: 'Page 42'
    })
  })

  it('still parses a citation with no where (older runs, and unheaded documents)', () => {
    const noWhere = '---\nsource: Book\ncite:\n  - chunk: 1\n    span: 5-9\n    quote: "text"\n---\n# x'
    expect(parseCitations(noWhere)[0].where).toBeUndefined()
    expect(parseCitations(noWhere)[0].quote).toBe('text')
  })
})

describe('resolveCitationSpan', () => {
  const content = 'Extend the sphere, and you take in a greater variety of parties.'

  it('a legacy citation (no quote) is trusted as-is', () => {
    const c: NoteCitation = { source: 'Book', chunk: 1, start: 0, end: 6 }
    expect(resolveCitationSpan(content, c)).toEqual({ status: 'unverified', start: 0, end: 6 })
  })

  it('a citation whose span still matches its quote is ok', () => {
    const c: NoteCitation = { source: 'Book', chunk: 1, start: 0, end: 18, quote: 'Extend the sphere,' }
    expect(resolveCitationSpan(content, c)).toEqual({ status: 'ok', start: 0, end: 18 })
  })

  it('relocates when the source drifted but the quote is still findable', () => {
    // The source was edited: the recorded span now points at the wrong text.
    const c: NoteCitation = { source: 'Book', chunk: 1, start: 0, end: 5, quote: 'a greater variety' }
    const res = resolveCitationSpan(content, c)
    expect(res.status).toBe('relocated')
    if ('start' in res) expect(content.slice(res.start, res.end)).toBe('a greater variety')
  })

  it('reports not-found when the quote is nowhere in the content', () => {
    const c: NoteCitation = { source: 'Book', chunk: 1, start: 0, end: 5, quote: 'never written here' }
    expect(resolveCitationSpan(content, c)).toEqual({ status: 'not-found' })
  })

  it('finds the place again when Revisit Notes put its two dates above it', () => {
    const source = (dates: string): string => `---\r\nkind: document\r\n${dates}---\r\n\r\nthe cat, the cat\r\nrevisit: 1\r\n`
    const [was, now] = [source(''), source('revisited: 2026-12-30\r\nrevisit: never\r\n')]
    const span = (text: string) => ({ start: text.lastIndexOf('the cat'), end: text.lastIndexOf('the cat') + 7 })
    const c: NoteCitation = { source: 'Book', chunk: 1, ...span(was) }
    expect(resolveCitationSpan(now, { ...c, quote: 'the cat' })).toEqual({ status: 'ok', ...span(now) })
    expect(resolveCitationSpan(now, c)).toEqual({ status: 'unverified', ...span(now) })
    expect(resolveCitationSpan(was, c)).toEqual({ status: 'unverified', ...span(was) })
  })

  it('says so when the quote fits both with and without the dates above it', () => {
    const quote = 'Exact evidence'
    const source = (dates: string): string =>
      `---\nkind: document\n${dates}---\nPage 1: ${quote} from the old study\nPage 2: ${quote} from the new study\n`
    const [was, now] = [source(''), source('revisited: 2026-12-30\nrevisit: 2027-01-29\n')]
    const cite = (start: number): NoteCitation => ({ source: 'Book', chunk: 1, start, end: start + quote.length, quote })
    expect(resolveCitationSpan(was, cite(was.lastIndexOf(quote))).status).toBe('ok')
    expect(resolveCitationSpan(now, cite(was.lastIndexOf(quote)))).toEqual({ status: 'ambiguous' })
    // Only one of the two places fits here.
    expect(resolveCitationSpan(now, cite(was.indexOf(quote)))).toMatchObject({ status: 'ok', start: now.indexOf(quote) })
  })

  it('finds a quote below the header that the dates brought, which can have the same words', () => {
    const was = 'Now revisit the plan. Then revisit it.\n'
    const now = `---\nrevisited: 2026-12-30\nrevisit: 2027-01-29\n---\n${was}`
    for (const start of [was.indexOf('revisit'), was.lastIndexOf('revisit')]) {
      const cite: NoteCitation = { source: 'Plan', chunk: 0, start, end: start + 7, quote: 'revisit' }
      expect(resolveCitationSpan(now, cite)).toEqual({ status: 'ok', start: now.length - was.length + start, end: now.length - was.length + start + 7 })
    }
  })

  describe('when the words are in the source more than once', () => {
    const cite = (start: number, quote: string): NoteCitation => ({ source: 'Book', chunk: 0, start, end: start + quote.length, quote })

    it('keeps the recorded place while it fits', () => {
      expect(resolveCitationSpan('the cat, the cat', cite(9, 'the cat'))).toEqual({ status: 'ok', start: 9, end: 16 })
    })

    it('does not guess once the recorded place no longer fits', () => {
      expect(resolveCitationSpan('Now the cat, the cat', cite(9, 'the cat'))).toEqual({ status: 'ambiguous' })
      expect(resolveCitationSpan('Now the cat, the\r\ncat', cite(0, 'the cat'))).toEqual({ status: 'ambiguous' })
      expect(resolveCitationSpan('Now ana na anana', cite(0, 'ana'))).toEqual({ status: 'ambiguous' })
      expect(resolveCitationSpan('Now anana', cite(0, 'ana'))).toEqual({ status: 'ambiguous' })
    })

    it('takes the only one with the same capitals', () => {
      expect(resolveCitationSpan('Now The cat, the cat', cite(0, 'the cat'))).toEqual({ status: 'relocated', start: 13, end: 20 })
      expect(resolveCitationSpan('Now The cat, THE cat', cite(0, 'the cat'))).toEqual({ status: 'ambiguous' })
    })

    it.each([['\n'], ['\r\n']])('looks for it below the header only, which can quote the same words (%j)', (end) => {
      const text = (body: string): string =>
        ['---', 'source: Report', 'cite:', '  - chunk: 0', '    quote: "Approved."', '---', '', ...body.split('\n')].join(end)
      const moved = text('New.\n\n> Approved.')
      const at = moved.lastIndexOf('Approved.')
      expect(resolveCitationSpan(moved, cite(at - 9, 'Approved.'))).toEqual({ status: 'relocated', start: at, end: at + 9 })
      expect(resolveCitationSpan(text('New.'), cite(at - 9, 'Approved.'))).toEqual({ status: 'not-found' })
    })

    it('finds a very long passage again', () => {
      const quote = 'A line of "text" (or more) in it.\n'.repeat(20_000).trim()
      expect(resolveCitationSpan(`Now ${quote}`, cite(0, quote))).toEqual({ status: 'relocated', start: 4, end: 4 + quote.length })
    })
  })
})

describe('resolveAskPassage', () => {
  const span = { start: 0, end: 8, quote: 'Evidence' }

  it('verifies the exact span in the opened bytes', () => {
    expect(resolveAskPassage('Evidence remains here.', span)).toEqual({ start: 0, end: 8 })
  })

  it('relocates only a unique unchanged quote', () => {
    expect(resolveAskPassage('A line above Evidence.', span)).toEqual({ start: 13, end: 21 })
    expect(resolveAskPassage('Here: Evidence. They copied Evidence.', span)).toBeNull()
    expect(resolveAskPassage('The claim was replaced.', span)).toBeNull()
  })

  it('does not trust the old place when the words are there twice', () => {
    // The first of three copies was deleted, so the second is now at its place.
    expect(resolveAskPassage('Evidence\n\nEvidence', span)).toBeNull()
  })

  it('says why no place is certain', () => {
    expect(passageProblem('Evidence, Evidence', 'Evidence', 'Log')).toContain('more than one place')
    expect(passageProblem('Replaced.', 'Evidence', 'Log')).toContain('may have changed')
  })
})

describe('editorSpan', () => {
  it('counts every line end once, as the editor does', () => {
    const content = 'a\r\nb\rc\nfound\r\nit'
    const start = content.indexOf('found')
    expect(editorSpan(content, start, content.length)).toEqual({ from: 6, to: 14 })
    expect('a\nb\nc\nfound\nit'.slice(6, 14)).toBe('found\nit')
  })
})

describe('parseDocumentNote', () => {
  const book = (fm: string): string => `---\nkind: document\n${fm}\n---\n\n## Page 1\n\ntext`

  it('reads the hash and the original path off a document note', () => {
    const note = book('document: "/books/A \\"quoted\\": name.pdf"\nhash: ' + 'a'.repeat(40))
    expect(parseDocumentNote(note)).toEqual({
      hash: 'a'.repeat(40),
      path: '/books/A "quoted": name.pdf'
    })
  })

  it('is null for anything that is not a document note', () => {
    expect(parseDocumentNote('# plain note')).toBeNull()
    expect(parseDocumentNote('---\nkind: claim\nhash: ' + 'a'.repeat(40) + '\n---\n# x')).toBeNull()
  })

  it('ignores a hash that is not one, and a document note that records neither', () => {
    expect(parseDocumentNote(book('hash: not-a-hash'))!.hash).toBeUndefined()
    expect(parseDocumentNote('---\nkind: document\n---\n\ntext')).toEqual({})
  })
})
