import { describe, it, expect } from 'vitest'
import { harvest, frontmatterKind } from './index'

describe('harvest', () => {
  it('retains authored YAML links and excludes literal citation markup in distilled notes', () => {
    const regular = '---\nsee: "[[Book]]"\n---\n# Authored'
    expect(harvest('/v/Authored.md', regular).triples)
      .toContainEqual({ subject: 'Authored', relation: 'links_to', object: 'Book' })
    const distilled = '---\nkind: claim\nquote: "Look at [[Book]]"\n---\n# Claim\n\n> Look at [[Book]]'
    expect(harvest('/v/Claim.md', distilled).triples).toEqual([])
  })
  it('takes the title from the first H1, else the file name', () => {
    expect(harvest('/v/Note.md', '# My Title\n\nbody').title).toBe('My Title')
    expect(harvest('/v/Some File.md', 'no heading here').title).toBe('Some File')
  })

  it('emits a links_to triple for each wikilink', () => {
    const { triples } = harvest('/v/A.md', 'see [[Graph Model]] and [[B]]')
    expect(triples).toEqual([
      { subject: 'A', relation: 'links_to', object: 'Graph Model' },
      { subject: 'A', relation: 'links_to', object: 'B' }
    ])
  })

  it('strips alias and heading from wikilink targets', () => {
    const { triples } = harvest('/v/A.md', '[[Target|shown text]] [[Other#Section]]')
    expect(triples.map((t) => t.object)).toEqual(['Target', 'Other'])
  })

  it('extracts typed fields, resolving wikilink values to their target', () => {
    const { triples } = harvest('/v/Paper.md', 'author:: [[Jane Doe]]\nstatus:: draft')
    expect(triples).toContainEqual({ subject: 'Paper', relation: 'author', object: 'Jane Doe' })
    expect(triples).toContainEqual({ subject: 'Paper', relation: 'status', object: 'draft', plain: true })
  })

  it('reads a property name in any alphabet', () => {
    const { triples } = harvest('/v/A.md', 'дата:: 1815\nétat civil:: née\n1st:: no\n')
    expect(triples).toEqual([
      { subject: 'A', relation: 'дата', object: '1815', plain: true },
      { subject: 'A', relation: 'état civil', object: 'née', plain: true }
    ])
  })

  it('reads several links with commas as several values, and a sentence as text', () => {
    const typed = (line: string): string[] => harvest('/v/A.md', line).triples
      .filter(({ relation }) => relation === 'author').map(({ object, plain }) => plain ? `text ${object}` : object)
    expect(typed('author:: [[Ada|Countess]], [[Bob]]')).toEqual(['Ada', 'Bob'])
    expect(typed('author:: [[Ada]] and [[Bob]]')).toEqual(['text [[Ada]] and [[Bob]]'])
  })

  it('names the note of a link with its own text in a table', () => {
    expect(harvest('/v/A.md', '| Who |\n| --- |\n| [[Ada\\|her]] |\n').triples)
      .toEqual([{ subject: 'A', relation: 'links_to', object: 'Ada' }])
  })

  it('reads code and links in a table cell by cell, as the editor shows them', () => {
    const table = (...rows: string[]): string => ['| Key | Example |', '| --- | --- |', ...rows].join('\n')
    expect(harvest('/v/A.md', table('| ` | `[[Ada\\|her]]` |')).triples).toEqual([])
    expect(harvest('/v/A.md', table('| ` | [[Ada\\|her]] |', '| ` | yes |')).triples)
      .toEqual([{ subject: 'A', relation: 'links_to', object: 'Ada' }])
    // The same with the line endings of Windows, and no `\r` in a title.
    expect(harvest('/v/A.md', `# T\r\n\r\n${table('| ` | `[[Ada\\|her]]` |').replaceAll('\n', '\r\n')}`))
      .toMatchObject({ title: 'T', triples: [] })
  })

  it('does not extract links or fields inside fenced code blocks', () => {
    const doc = ['```', 'see [[NotALink]]', 'key:: not a field', '```', 'real [[Link]]'].join('\n')
    const { triples } = harvest('/v/A.md', doc)
    expect(triples).toEqual([{ subject: 'A', relation: 'links_to', object: 'Link' }])
  })

  it('returns the raw content as the FTS text payload', () => {
    const doc = '# T\n\nsearchable words'
    expect(harvest('/v/T.md', doc).text).toBe(doc)
  })

  it('records the frontmatter kind, defaulting to note', () => {
    expect(harvest('/v/A.md', '# A').kind).toBe('note')
    expect(harvest('/v/A.md', '---\nkind: concept\n---\n# A').kind).toBe('concept')
  })

  it('gives a kind: document note the cheap path — a title, no triples', () => {
    const book = '---\nkind: document\ndocument: "/books/Sapiens.epub"\n---\n\n# Sapiens\n\nsee [[Fire]]\nauthor:: [[Harari]]'
    const h = harvest('/v/Sources/Sapiens.md', book)
    expect(h.kind).toBe('document')
    expect(h.title).toBe('Sapiens')
    expect(h.triples).toEqual([]) // a book's prose is not a knowledge edge
    expect(h.text).toBe(book) // still fully searchable
  })

  it('keeps the days a generated note comes back, and nothing else of its header', () => {
    for (const kind of ['document', 'claim']) {
      const marked = `---\r\nkind: ${kind}\r\nby: me\r\nrevisited: 2026-12-30\r\nRevisit: "2027-01-29"\r\n---\r\n# Text`
      expect(harvest('/v/A.md', marked).triples).toEqual([
        { subject: 'A', relation: 'revisited', object: '2026-12-30', plain: true },
        { subject: 'A', relation: 'Revisit', object: '2027-01-29', plain: true }
      ])
      expect(harvest('/v/A.md', marked, { linkedFieldsOnly: true }).triples.filter(() => kind === 'claim')).toEqual([])
    }
  })

  it('falls back to the file name for a document with no H1', () => {
    expect(harvest('/v/Sources/Book.md', '---\nkind: document\n---\n\ntext').title).toBe('Book')
  })
})

describe('the YAML header of an ordinary note', () => {
  const edges = (content: string, path = '/v/N.md', options = {}): string[] =>
    harvest(path, content, options).triples.map((t) => `${t.relation} ${t.object}`)

  // The layout Obsidian's property editor saves.
  const obsidian = [
    '---', 'tags:', '  - history', '  - "#computing/early"', 'aliases:', '  - Countess of Lovelace', '  - A. A. L.',
    'author: "[[Ada Lovelace]]"', 'related:', '  - "[[Charles Babbage|Babbage]]"', '  - "[[Engine#Mill]]"',
    'created: 2026-01-02', 'done: true', 'cssclasses: []', '---', '# Notes', '', 'See [[Body]].'
  ]

  it.each([['LF', '\n'], ['CRLF', '\r\n']])('reads a header written by Obsidian (%s)', (_name, eol) => {
    const h = harvest('/v/N.md', obsidian.join(eol))
    expect(h.triples.map((t) => `${t.relation} ${t.object}`).sort()).toEqual([
      'author Ada Lovelace', 'created 2026-01-02', 'done true',
      'links_to Ada Lovelace', 'links_to Body', 'links_to Charles Babbage', 'links_to Engine',
      'related Charles Babbage', 'related Engine', 'tags computing/early', 'tags history'
    ])
    expect(h.aliases).toEqual(['Countess of Lovelace', 'A. A. L.'])
    expect(h.title).toBe('Notes')
  })

  it('gives a header link the same triples as a field in the text', () => {
    expect(edges('---\nauthor: "[[Ada]]"\n---\n').sort()).toEqual(edges('author:: [[Ada]]').sort())
    expect(edges('---\nauthor: [[Ada]]\n---\n').sort()).toEqual(edges('author:: [[Ada]]').sort())
  })

  it('reads one-line tags and aliases', () => {
    const h = harvest('/v/N.md', '---\ntags: [a, "#b", #c]\naliases: [X, Y, X, "[[Z]]", "C#", "p|q"]\n---\n')
    expect(h.triples.filter((t) => t.relation === 'tags').map((t) => t.object)).toEqual(['a', 'b', 'c'])
    expect(h.aliases).toEqual(['X', 'Y'])
    expect(harvest('/v/N.md', '---\naliases: Only one\n---').aliases).toEqual(['Only one'])
  })

  it('never turns a reserved key into a property', () => {
    const reserved = ['source: Book', 'hash: abc', 'document: "/a.pdf"', 'vault-snapshot: "x"', 'vault-x: y',
      'where: here', 'quote: words', 'span: 1-2', 'chunk: 0', 'cite:', '  - chunk: 0', '    span: 1-2']
    expect(edges(['---', 'kind: recipe', ...reserved, 'mine: yes', '---', ''].join('\n'))).toEqual(['mine yes'])
  })

  it('leaves generated notes and saved maps as they were', () => {
    const header = 'mine: yes\naliases: [X]\nsee: "[[Y]]"\n---\n'
    for (const kind of ['document', 'theme', 'concept', 'claim', 'entity']) {
      expect(harvest('/v/N.md', `---\nkind: ${kind}\n${header}`)).toMatchObject({ triples: [], aliases: [] })
    }
    expect(harvest('/v/N.map.md', `---\n${header}`).aliases).toEqual([])
    expect(edges(`---\n${header}`, '/v/N.map.md')).toEqual(['links_to Y'])
  })

  it('reads only linked properties when asked for linked fields', () => {
    expect(edges('---\na: x\nb: "[[Y]]"\n---\n', '/v/N.md', { linkedFieldsOnly: true }).sort())
      .toEqual(['b Y', 'links_to Y'])
  })

  it('does not take a rule in the body for a header', () => {
    expect(edges('# T\n\n---\nstatus: open\n---\n')).toEqual([])
    expect(edges('\n---\nstatus: open\n---\n')).toEqual([])
    expect(edges('---\n\n# T\n\nstatus: open\n\n---\n')).toEqual([])
    expect(edges('---\nstatus: never closed\n')).toEqual([])
  })

  it('survives malformed YAML and keeps the text searchable', () => {
    const doc = '---\nstatus: [open\nauthor: "[[Ada]]\n: :\n}{\nyear: 1843\n---\nSee [[Body]].'
    const h = harvest('/v/N.md', doc)
    expect(h.triples.map((t) => `${t.relation} ${t.object}`).sort())
      .toEqual(['links_to Ada', 'links_to Body', 'year 1843'])
    expect(h.text).toBe(doc)
  })
})

describe('frontmatterKind', () => {
  it('reads a known kind from a leading frontmatter block', () => {
    for (const k of ['document', 'theme', 'concept', 'claim', 'entity'])
      expect(frontmatterKind(`---\nkind: ${k}\n---\n# x`)).toBe(k)
  })

  it('is note for no frontmatter, an unknown kind, or a mention in the body', () => {
    expect(frontmatterKind('# x')).toBe('note')
    expect(frontmatterKind('---\nkind: recipe\n---\n# x')).toBe('note')
    expect(frontmatterKind('---\nkind: my own thing\n---\n# x')).toBe('note')
    expect(frontmatterKind('# x\n\nkind: document')).toBe('note')
  })

  it('reads a kind that is not the first frontmatter line', () => {
    expect(frontmatterKind('---\nsource: Book\nkind: claim\n---\n# x')).toBe('claim')
  })
})
