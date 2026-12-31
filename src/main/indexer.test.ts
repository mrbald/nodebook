import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { VaultIndex } from './indexer'

let root: string
let dbPath: string
let index: VaultIndex | undefined

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nodebook-indexer-'))
  dbPath = join(root, '.nodebook', 'index.db')
})
afterEach(() => {
  index?.close()
  index = undefined
  rmSync(root, { recursive: true, force: true })
})

const ADA = '/v/Ada Lovelace.md'
const BABBAGE = '/v/Charles Babbage.md'
const LOG = '/v/Log.md'

describe('aliases in the index', () => {
  it('gives the side panel, the map and the link resolver one answer', () => {
    index = new VaultIndex(dbPath)
    index.indexFile(ADA, '---\naliases: [Countess, Log]\n---\n# Ada')
    index.indexFile(LOG, 'Met [[Countess]]. See [[Log]].')

    expect(index.noteAliases()).toEqual([{ alias: 'Countess', path: ADA }, { alias: 'Log', path: ADA }])
    expect(index.linkResolver()('Countess', LOG)).toMatchObject({ id: ADA, ambiguous: false })
    expect(index.linkResolver()('Log', ADA).id).toBe(LOG)
    expect(index.backlinksToFile(ADA)).toEqual([{ source_file: LOG, relation: 'links_to' }])
    expect(index.graph(LOG).edges).toEqual([{ source: LOG, target: ADA, relation: 'links_to' }])
    expect(index.graph(LOG).nodes.some((n) => n.ghost)).toBe(false)
  })

  it('reports an alias two notes claim as ambiguous on the map', () => {
    index = new VaultIndex(dbPath)
    index.indexFile(ADA, '---\naliases: [Pioneer]\n---\n')
    index.indexFile(BABBAGE, '---\naliases: [Pioneer]\n---\n')
    index.indexFile(LOG, '[[Pioneer]]')
    expect(index.graph(LOG).ambiguousTargets).toBe(1)
    expect(index.backlinksToFile(ADA)).toHaveLength(1)
    expect(index.backlinksToFile(BABBAGE)).toEqual([])
  })

  it('folds a same_as link that uses an alias, on the map and in the panel', () => {
    index = new VaultIndex(dbPath)
    index.indexFile(ADA, '---\naliases: [Countess]\n---\n')
    index.indexFile(BABBAGE, '[[Log]]')
    index.indexFile(LOG, 'same_as:: [[Countess]]')
    expect(index.sameAs(ADA)).toEqual([{ path: LOG, name: 'Log' }])
    expect(index.graph(BABBAGE).edges).toEqual([{ source: BABBAGE, target: ADA, relation: 'links_to' }])
  })

  it('treats a value without brackets as text, even when a note has that name', () => {
    index = new VaultIndex(dbPath)
    index.indexFile(LOG, '---\ntags: [Countess]\nfriend: "[[Countess]]"\n---\nmood:: Countess\n')
    // The body also links there, which does not turn the plain values into links.
    index.indexFile(BABBAGE, '---\ntags: [Countess]\nsame_as: Countess\n---\nSee [[Countess]].\n')
    index.indexFile(ADA, '---\naliases: [Countess]\n---\n')
    expect(index.backlinksToFile(ADA).filter(({ source_file }) => source_file === BABBAGE))
      .toEqual([{ source_file: BABBAGE, relation: 'links_to' }])
    expect(index.sameAs(BABBAGE)).toEqual([])
    expect(index.outbound(BABBAGE)).toEqual([
      { relation: 'links_to', object: 'Countess' },
      { relation: 'same_as', object: 'Countess', plain: true }, { relation: 'tags', object: 'Countess', plain: true }
    ])
  })

  it('forgets an alias when the header drops it or the note goes', () => {
    index = new VaultIndex(dbPath)
    index.indexFile(LOG, '[[Countess]]')
    index.indexFile(ADA, '---\naliases: [Countess]\n---\n')
    expect(index.backlinksToFile(ADA)).toHaveLength(1)
    index.indexFile(ADA, '# Ada')
    expect(index.backlinksToFile(ADA)).toEqual([])
    index.indexFile(ADA, '---\naliases: [Countess]\n---\n')
    index.removeFile(ADA)
    expect(index.noteAliases()).toEqual([])
  })
})

describe('opening an index an older build wrote', () => {
  // The notes exist only in the index, so reading or writing one would fail.
  const NOTES: [path: string, kind: string, body: string, links: string[]][] = [
    [ADA, 'note', '---\r\naliases: [Countess]\r\nborn: 1815\r\nfriend: "[[Charles Babbage]]"\r\n---\r\n# Ada', ['Charles Babbage']],
    ['/v/Claim.md', 'claim', '---\nkind: claim\nsource: Book\nmine: yes\n---\nsource:: [[Book]]', ['Book']],
    [LOG, 'note', 'Met [[Countess]].\n\nmood:: calm\n\n---\nstatus: open\n---\n', ['Countess']]
  ]

  function writeOldIndex(version: 0 | 1 | 2): void {
    new VaultIndex(dbPath).close() // makes the folder
    rmSync(dbPath, { force: true })
    const db = new Database(dbPath)
    db.exec(`
      CREATE TABLE files (id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, title TEXT, mtime INTEGER
        ${version ? ", kind TEXT NOT NULL DEFAULT 'note'" : ''}${version === 2 ? ', aliases TEXT' : ''});
      CREATE VIRTUAL TABLE notes_fts USING fts5(title, body);
      CREATE TABLE triples (subject TEXT NOT NULL, relation TEXT NOT NULL, object TEXT NOT NULL, source_file TEXT NOT NULL);
    `)
    for (const [i, [path, kind, body, links]] of NOTES.entries()) {
      db.prepare('INSERT INTO files (id, path, title, mtime) VALUES (?, ?, ?, ?)').run(i + 1, path, 'T', 1000 + i)
      if (version) db.prepare('UPDATE files SET kind = ? WHERE id = ?').run(kind, i + 1)
      db.prepare('INSERT INTO notes_fts (rowid, title, body) VALUES (?, ?, ?)').run(i + 1, 'T', body)
      for (const object of links) db.prepare('INSERT INTO triples VALUES (?, ?, ?, ?)').run('s', 'links_to', object, path)
    }
    db.pragma(`user_version = ${version}`)
    db.close()
  }

  it.each([0, 1, 2] as const)('reads notes once from the indexed text (version %i)', (version) => {
    writeOldIndex(version)
    index = new VaultIndex(dbPath)

    expect(index.outbound(ADA)).toEqual([
      { relation: 'born', object: '1815', plain: true },
      { relation: 'friend', object: 'Charles Babbage' },
      { relation: 'links_to', object: 'Charles Babbage' }
    ])
    expect(index.backlinksToFile(ADA)).toEqual([{ source_file: LOG, relation: 'links_to' }])
    // A note without a header is read again too.
    expect(index.outbound(LOG)).toContainEqual({ relation: 'mood', object: 'calm', plain: true })
    // `mine: yes` sits in a generated note's header, which is bookkeeping.
    expect(index.outbound('/v/Claim.md')).toEqual([
      { relation: 'links_to', object: 'Book' }, { relation: 'source', object: 'Book' }
    ])
    expect(index.graphRows().files.map(({ path, kind }) => [path, kind])).toEqual(NOTES.map(([path, kind]) => [path, kind]))
    // Unchanged mtimes, so the vault-open scan still skips every file.
    expect([...index.knownFiles().values()]).toEqual([1000, 1001, 1002])

    index.close()
    const db = new Database(dbPath)
    expect(db.pragma('user_version', { simple: true })).toBe(6)
    db.prepare('DELETE FROM triples').run()
    db.close()
    index = new VaultIndex(dbPath)
    expect(index.stats().triples).toBe(0) // not read a second time
  })
})

describe('notes to revisit', () => {
  const DAY = 86_400_000
  const old = Date.parse('2026-06-10T12:00:00')

  it('reads answers from the header and leaves out maps, generated notes and unknown ages', () => {
    index = new VaultIndex(dbPath)
    index.indexFile('/v/Due.md', '---\nrevisited: 2026-11-03\nrevisit: 2026-12-03\n---\n# Due note\n\nFirst words.', old)
    index.indexFile('/v/Never.md', '---\nrevisit: never\n---\n# Never', old)
    index.indexFile('/v/Body.md', '# Body\n\nrevisit:: never\n\n[[Linked]] and [[Linked]]', old)
    index.indexFile('/v/Linked.md', '# Linked\n\nText.', old)
    index.indexFile('/v/2026-06-10.md', '# 2026-06-10\n\n', old)
    index.indexFile('/v/Fresh.md', '# Fresh\n\n[[Linked]]', Date.parse('2026-12-29T12:00:00'))
    index.indexFile('/v/Unknown.md', '# Unknown')
    index.indexFile('/v/Plan.map.md', '# Plan\n- a', old)
    index.indexFile('/v/Claim.md', '---\nkind: claim\n---\n# Claim', old)
    index.indexFile('/v/Overview.md', '# Overview', old)
    const notes = index.revisitNotes('2026-12-30', (path) => path.endsWith('/Overview.md'))
    expect(notes.map(({ title, due, why }) => [title, due, why])).toEqual([
      ['Due note', true, 'due since 3 December'],
      ['Linked', false, '2 notes link here'],
      ['Body', false, 'not changed since June']
    ])
    expect(notes[0].preview).toContain('First words.')
  })

  it('brings back a marked note of any kind, and never suggests one from a source', () => {
    index = new VaultIndex(dbPath)
    const notes = (header: string): void => {
      for (const kind of ['document', 'theme', 'concept', 'claim', 'entity'])
        index!.indexFile(`/v/Book/${kind}.md`, `---\nkind: ${kind}\n${header}---\n# ${kind}\n\nWords.`, old)
      index!.indexFile('/v/Research/Overview.md', `---\n${header || 'by: me\n'}---\n# Overview\n\nWords.`, old)
      index!.indexFile('/v/Plan.map.md', `---\n${header || 'by: me\n'}---\n- revisit:: 2026-12-03`, old)
    }
    const found = (today: string): string[] =>
      index!.revisitNotes(today, (path) => path.endsWith('/Overview.md')).map(({ title }) => title)
    notes('')
    expect(found('2026-12-30')).toEqual([])
    expect(index.revisitDue('2026-12-30')).toBe(false)
    for (const header of ['revisit: never\n', 'revisit: soon\n', 'cite:\n  - revisit: 2026-12-03\n']) {
      notes(header)
      expect(found('2026-12-30')).toEqual([])
    }
    notes('revisited: 2026-11-30\nrevisit: 2026-12-30\n')
    expect(found('2026-12-29')).toEqual([])
    expect(index.revisitDue('2026-12-29')).toBe(false)
    expect(found('2026-12-30')).toEqual(['claim', 'concept', 'document', 'entity', 'theme'])
    index.removeFile('/v/Book/claim.md')
    expect(found('2026-12-30')).toEqual(['concept', 'document', 'entity', 'theme', 'Overview'])
    expect(index.revisitDue('2026-12-30')).toBe(true)
    // The dates are the reader's, so a map of the book stays as it was.
    expect(index.graphRows().triples).toEqual([])
  })

  it('tells whether a note is due as the list does', () => {
    index = new VaultIndex(dbPath)
    const due = (content: string): boolean => {
      index!.indexFile(ADA, content, old)
      const listed = index!.revisitNotes('2026-12-30', () => false).some((note) => note.due)
      expect(index!.revisitDue('2026-12-30')).toBe(listed)
      return listed
    }
    for (const day of ['2026-12-30', '"2026-12-03"', "2025-01-01 # mine"]) expect(due(`---\nRevisit: ${day}\n---\nText`)).toBe(true)
    for (const day of ['2026-12-31', 'never', '2026-02-30', '12 days', '']) expect(due(`---\nrevisit: ${day}\n---\nText`)).toBe(false)
    expect(due('Text\n\nrevisit:: 2026-12-03')).toBe(false)
    expect(due('---\nrevisit: 2027-01-30\n---\nText\n\nrevisit:: 2026-12-03')).toBe(false)
    index.removeFile(ADA)
    expect(index.revisitDue('2026-12-30')).toBe(false)
  })

  it('keeps the two dates off the maps, and in the note\'s own properties', () => {
    index = new VaultIndex(dbPath)
    index.indexFile(ADA, '---\nborn: 1815\nrevisited: 2026-12-30\nRevisit: never\n---\n# Ada', old + DAY)
    expect(index.graph(ADA).edges.map((edge) => edge.relation)).toEqual(['born'])
    expect(index.outbound(ADA).map((link) => link.relation)).toEqual(expect.arrayContaining(['revisited', 'Revisit']))
  })
})

describe('the passage behind a search result', () => {
  const only = (query: string) => {
    const hits = index!.search(query)
    expect(hits).toHaveLength(1)
    return hits[0]
  }
  const filler = 'Nothing to see in this line of the note.\n\n'.repeat(40)

  it('is the exact text the snippet shows, from the matching place', () => {
    index = new VaultIndex(dbPath)
    const body = `# Machines\r\n\r\n${filler}He said <mark>so</mark>… then a brass\r\ncogwheel turned [once] and stopped.\r\n\r\n${filler}`
    index.indexFile(ADA, body)
    const { snippet, passage } = only('cogwheel')
    expect(snippet).toContain('<mark>cogwheel</mark>')
    expect(passage).toContain('brass\r\ncogwheel')
    expect(body.split(passage!)).toHaveLength(2)
    expect(snippet.replace('<mark>cogwheel</mark>', 'cogwheel').replace(/^…|…$/g, '').trim()).toBe(passage)
  })

  it('is absent when only the file name or the title heading matched', () => {
    index = new VaultIndex(dbPath)
    index.indexFile(ADA, 'Wrote the first program.')
    index.indexFile(BABBAGE, `---\nborn: 1791\n---\n# Difference engine\n\n${filler}`)
    expect(only('Lovelace').passage).toBeUndefined()
    expect(only('engine').snippet).toContain('<mark>engine</mark>')
    expect(only('engine').passage).toBeUndefined()
  })

  it('is there when the text below the title or another heading matched', () => {
    index = new VaultIndex(dbPath)
    index.indexFile(ADA, `# Ada\n\nAda wrote it.`)
    index.indexFile(BABBAGE, `# Babbage\n\n${filler}# Engine parts\n\n${filler}`)
    expect(only('Ada').passage).toContain('Ada wrote it.')
    expect(only('engine').passage).toContain('# Engine')
  })

  it('takes no longer to find in one long line than in many', () => {
    index = new VaultIndex(dbPath)
    const text = 'the cogwheel turned in the hall and '
    const time = (body: string): number => {
      index!.indexFile(ADA, `${body}brass`)
      const start = performance.now()
      // Both read all of the note: `brass` is at its end, `Lovelace` only in its title.
      expect(only('brass the').passage).toContain('the hall and')
      expect(only('Lovelace the').passage).toContain('the cogwheel')
      return performance.now() - start
    }
    const lines = time(text.replace(/ $/, '\n').repeat(28_000))
    expect(time(text.repeat(28_000))).toBeLessThan(10 * lines + 1000)
  })

  it('is the best chunk for a match by meaning, and the words for a match by both', () => {
    index = new VaultIndex(dbPath)
    const near = 'Gears drive the clock.'
    index.indexFile(ADA, `# Ada\n\nAn opening.\n\n## Clocks\n\n${near}\n\n## Boats\n\nSails.`)
    index.indexFile(BABBAGE, '# Babbage\n\nA cogwheel here.')
    index.enableTalk()
    index.setEmbedDims(2, 'fixed-test-vectors')
    index.chunkIndexedFile(ADA)
    index.chunkIndexedFile(BABBAGE)
    const generation = index.talkGeneration!
    index.putEmbeddings(generation, index.talkPending(generation).map(({ id, text }) => ({
      id, vector: Float32Array.from(text.includes(near) ? [1, 0] : [0, 1])
    })))
    const hits = index.talkSearch('cogwheel', Float32Array.from([1, 0]))
    const by = (path: string) => hits.find((hit) => hit.path === path)!
    expect(by(ADA)).toMatchObject({ semantic: true, passage: near })
    expect(by(ADA).snippet).toContain(near)
    expect(by(BABBAGE)).toMatchObject({ semantic: true })
    expect(by(BABBAGE).snippet).toContain('<mark>cogwheel</mark>')
    expect(by(BABBAGE).passage).toContain('A cogwheel here.')
  })
})
