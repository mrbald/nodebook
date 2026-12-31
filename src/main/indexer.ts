import { noteGist } from '../shared/markdown/noteGist'
import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { basename, dirname } from 'path'
import { createHash, randomUUID } from 'crypto'
import { getLoadablePath } from 'sqlite-vec'
import { targetResolver, type NoteAlias } from '../shared/markdown/resolveTarget'
import { harvest, type Triple } from './harvest'
import { VectorStore, dropTalkTables, ftsMatch, sqliteExtensionPath, type PendingChunk } from './rag/store'
import { chunkMarkdown, type Chunk } from './rag/chunk'
import { rrfRank } from './rag/rrf'
import { matchSpans, passageFinder } from './passage'
import {
  buildGraph,
  noteName,
  sameAsTwins,
  SAME_AS,
  type TripleRow,
  type GraphRows
} from './graph'
import type { Backlink, GraphData, GraphOptions, OutlineSuggestion, Outbound, RevisitNote, SameAsTwin, SearchHit, VaultThemesData } from '../shared/types'
import { readGraphRows } from './graphRows'
import { queryNotes } from './noteQuery'
import { chooseNotes, hasText, isDue, readAnswer, type Answer } from '../shared/revisit'
import { localDay } from '../shared/day'
import type { NoteQuery, NoteQueryRow } from '../shared/properties'
import type { SuggestOptions } from './outlineSuggest'
import type { VaultThemesWork } from './vaultThemes.worker'

/** What the notes in an index were last read for (`PRAGMA user_version`): 1 is
 *  `kind`, 2 is header properties and aliases, 3 is plain values, 4 is property
 *  names in any alphabet and several links in one property, 5 is header names
 *  with a colon and links in tables with `\r\n` line ends, 6 is the days that
 *  distilled notes and sources come back. Bump it when notes already indexed need
 *  reading again. */
const READ_VERSION = 6

/** Tells whether a note is still the text that the reader was shown. */
export const textStamp = (content: string): string => createHash('sha256').update(content).digest('hex')

/** Aliases as `files.aliases` stores them: null for the many notes with none. */
function aliasColumn(aliases: string[]): string | null {
  return aliases.length ? JSON.stringify(aliases) : null
}

export interface RetrievedPassage extends Chunk {
  file: string
}

/** A chunk's exact source text. The index puts its heading in front for context. */
const chunkSource = ({ heading, text }: Pick<Chunk, 'heading' | 'text'>): string =>
  text.slice(heading ? heading.length + 2 : 0)

/** Suggest an outline from rows already read, for a book that is not merged. */
export function suggestFromRows(
  root: string, rows: GraphRows, outline: SuggestOptions, signal: AbortSignal
): Promise<OutlineSuggestion | null> {
  return runVaultThemes({ root, rows, outline }, signal)
}

async function runVaultThemes<Data>(work: VaultThemesWork, signal: AbortSignal): Promise<Data | null> {
  const { default: makeVaultThemesWorker } = await import('./vaultThemes.worker?nodeWorker')
  if (signal.aborted) return null
  return new Promise((resolve, reject) => {
    const worker = makeVaultThemesWorker({ workerData: work })
    // Stopping the worker while it is inside SQLite ends the whole app. So it reads
    // the notes to the end, and only the work after that can be cut short.
    let read = false
    const abort = (): void => {
      resolve(null)
      if (read) void worker.terminate()
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.on('message', (message: 'read' | { data: Data }) => {
      if (message !== 'read') return resolve(message.data)
      read = true
      if (signal.aborted) void worker.terminate()
    })
    worker.once('error', reject)
    worker.once('exit', (code) => {
      signal.removeEventListener('abort', abort)
      reject(new Error(`Themes worker exited without a result (${code}).`))
    })
  })
}

/**
 * The per-vault index: FTS5 full text + a triple store, in a single SQLite DB
 * under `<vault>/.nodebook/` (gitignored — it is rebuildable and must never
 * become a second source of truth). Re-indexing a file is delete-then-insert
 * in one transaction, so it is idempotent no matter how often it fires.
 */
export class VaultIndex {
  readonly id = randomUUID()
  private incoming: Map<string, Backlink[]> | null = null
  private themesRevision = 0
  private themesVectorRevision = 0
  private themesCache: {
    model: string | null
    revision: number
    vectorRevision: number
    data: VaultThemesData
  } | null = null
  private db: Database.Database
  /** Vector/semantic layer — null until "talk to docs" is enabled. */
  private vec: VectorStore | null = null

  constructor(private dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this.migrate()
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS files (
        id INTEGER PRIMARY KEY,
        path TEXT UNIQUE NOT NULL,
        title TEXT,
        mtime INTEGER,
        kind TEXT NOT NULL DEFAULT 'note',
        aliases TEXT
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(title, body);
      CREATE TABLE IF NOT EXISTS triples (
        subject TEXT NOT NULL,
        relation TEXT NOT NULL,
        object TEXT NOT NULL,
        source_file TEXT NOT NULL,
        plain INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_triples_object ON triples(object);
      CREATE INDEX IF NOT EXISTS idx_triples_source ON triples(source_file);
      CREATE INDEX IF NOT EXISTS idx_triples_relation ON triples(relation);
      CREATE INDEX IF NOT EXISTS idx_triples_revisit ON triples(object, source_file) WHERE lower(relation) = 'revisit';
    `)
    this.addColumns()
    this.rereadNotes()
    // Earlier builds dropped chunks but left a copy of the text in chunk FTS.
    if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'chunks'").get())
      this.db.exec('DROP TABLE IF EXISTS chunks_fts')
  }

  /**
   * `files.kind` is what a note IS (`note` by default; `document` for a whole
   * converted book, `theme`, `concept`, …). `files.aliases` is a JSON list of
   * its other names, or null. `triples.plain` marks a value that is text and not
   * a link. All are additive, so an index written by an older build opens
   * unchanged: each column is added once, guarded by a pragma check rather than
   * a try/catch.
   */
  private addColumns(): void {
    const add = (table: string, column: string, type: string): void => {
      const cols = this.db.pragma(`table_info(${table})`) as { name: string }[]
      if (!cols.some((c) => c.name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
    }
    add('files', 'kind', "TEXT NOT NULL DEFAULT 'note'")
    add('files', 'aliases', 'TEXT')
    add('triples', 'plain', 'INTEGER NOT NULL DEFAULT 0')
  }

  /**
   * One-time: read again the notes an older build indexed.
   *
   * The vault-open scan is mtime-gated, so an unchanged file is never re-parsed
   * and would keep the rows the older build gave it. The index already holds
   * every note's text (FTS body), so this reads from there and touches no file.
   * `user_version` is set in the same transaction, so this runs once per vault,
   * or again if interrupted.
   */
  private rereadNotes(): void {
    if ((this.db.pragma('user_version', { simple: true }) as number) >= READ_VERSION) return
    this.db.transaction(() => {
      const ids = this.db.prepare('SELECT id FROM files').pluck().all() as number[]
      const read = this.db.prepare(
        'SELECT path, body FROM files JOIN notes_fts ON notes_fts.rowid = files.id WHERE files.id = ?'
      )
      const update = this.db.prepare('UPDATE files SET kind = ?, aliases = ? WHERE id = ?')
      for (const id of ids) {
        const row = read.get(id) as { path: string; body: string } | undefined
        if (!row) continue
        const { triples, aliases, kind } = harvest(row.path, row.body)
        update.run(kind, aliasColumn(aliases), id)
        this.replaceTriples(row.path, triples)
      }
      this.db.pragma(`user_version = ${READ_VERSION}`)
    })()
  }

  private replaceTriples(path: string, triples: Triple[]): void {
    this.db.prepare('DELETE FROM triples WHERE source_file = ?').run(path)
    const insert = this.db.prepare(
      'INSERT INTO triples (subject, relation, object, source_file, plain) VALUES (?, ?, ?, ?, ?)'
    )
    for (const t of triples) insert.run(t.subject, t.relation, t.object, path, t.plain ? 1 : 0)
  }

  /** Re-parse one file and replace all of its rows (FTS + triples). */
  indexFile(path: string, content: string, mtime = 0): void {
    const { title, text, triples, aliases, kind } = harvest(path, content)
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO files (path, title, mtime, kind, aliases) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(path) DO UPDATE SET title = excluded.title, mtime = excluded.mtime,
             kind = excluded.kind, aliases = excluded.aliases`
        )
        .run(path, title, mtime, kind, aliasColumn(aliases))
      const id = (this.db.prepare('SELECT id FROM files WHERE path = ?').get(path) as { id: number })
        .id

      this.db.prepare('DELETE FROM notes_fts WHERE rowid = ?').run(id)
      this.db.prepare('INSERT INTO notes_fts (rowid, title, body) VALUES (?, ?, ?)').run(
        id,
        title,
        text
      )

      this.replaceTriples(path, triples)
      this.vec?.chunkFile(path, content)
    })()
    this.incoming = null
    this.themesRevision++
  }

  /** Drop a file's rows (external delete). */
  removeFile(path: string): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT id FROM files WHERE path = ?').get(path) as
        | { id: number }
        | undefined
      if (!row) return
      this.db.prepare('DELETE FROM notes_fts WHERE rowid = ?').run(row.id)
      this.db.prepare('DELETE FROM files WHERE id = ?').run(row.id)
      this.db.prepare('DELETE FROM triples WHERE source_file = ?').run(path)
      this.vec?.removeFile(path)
    })()
    this.incoming = null
    this.themesRevision++
  }

  /** Files that link to (or otherwise reference) `target`, with the relation. */
  backlinks(target: string): Backlink[] {
    return this.db
      .prepare(
        `SELECT DISTINCT source_file, relation FROM triples
         WHERE object = ? ORDER BY relation, source_file`
      )
      .all(target) as Backlink[]
  }

  /** Where a link leads, as the editor, side panel and map see it: file names
   *  first, then aliases. Main-process code that follows links uses this. It is a
   *  snapshot, so take a new one after the index changes. */
  linkResolver(): ReturnType<typeof targetResolver> {
    const paths = this.db.prepare('SELECT path FROM files').pluck().all() as string[]
    return targetResolver(paths, this.noteAliases())
  }

  /** Every alias in the vault with the note that declares it. */
  noteAliases(): NoteAlias[] {
    const rows = this.db
      .prepare('SELECT path, aliases FROM files WHERE aliases IS NOT NULL ORDER BY path')
      .all() as { path: string; aliases: string }[]
    return rows.flatMap(({ path, aliases }) =>
      (JSON.parse(aliases) as string[]).map((alias) => ({ alias, path }))
    )
  }

  /** Resolve incoming links by their source folder, exactly as the editor does. */
  backlinksToFile(path: string): Backlink[] {
    if (!this.incoming) {
      const resolve = this.linkResolver()
      const links = this.db.prepare(
        `SELECT source_file, relation, object FROM triples WHERE NOT plain ORDER BY source_file, relation`
      ).iterate() as Iterable<Pick<TripleRow, 'source_file' | 'relation' | 'object'>>
      const incoming = new Map<string, Backlink[]>()
      for (const { source_file, relation, object } of links) {
        const target = resolve(object, source_file).id
        if (source_file === target || target.startsWith('ghost:')) continue
        const rows = incoming.get(target)
        const last = rows?.at(-1)
        if (last?.source_file === source_file && last.relation === relation) continue
        const link = { source_file, relation }
        if (rows) rows.push(link)
        else incoming.set(target, [link])
      }
      this.incoming = incoming
    }
    return this.incoming.get(path) ?? []
  }

  /** Outbound edges from one note: its `[[links]]` and `key:: value` fields. */
  outbound(sourceFile: string): Outbound[] {
    return this.db
      .prepare(
        `SELECT DISTINCT relation, object, plain FROM triples
         WHERE source_file = ? ORDER BY relation, object`
      )
      .all(sourceFile)
      .map((row) => {
        const { relation, object, plain } = row as { relation: string; object: string; plain: 0 | 1 }
        return plain ? { relation, object, plain: true } : { relation, object }
      })
  }

  /** Full-text search over titles + bodies, prefix-matched, best first, with a
   * matching snippet. The `<mark>` markers are parsed into React elements by the
   * renderer (never innerHTML), so note content can't inject HTML. */
  search(query: string): SearchHit[] {
    const fts = ftsMatch(query, 'AND')
    if (!fts) return []
    const rows = this.db
      .prepare(
        `SELECT f.path AS path, f.title AS title, body
         FROM notes_fts JOIN files f ON f.id = notes_fts.rowid
         WHERE notes_fts MATCH ? ORDER BY rank LIMIT 50`
      )
      .all(fts) as { path: string; title: string; body: string }[]
    return this.db.transaction(() => {
      const passages = passageFinder(this.db, query)
      const hits = rows.map(({ path, title, body }) => ({ path, title, ...passages.find(body, title) }))
      passages.close()
      return hits
    })()
  }

  /** Notes with the given properties. The words search never comes here. */
  queryNotes(query: NoteQuery): NoteQueryRow[] {
    return queryNotes(this.db, () => this.linkResolver(), query)
  }

  /** Whether some note is due on `today`. Cheap enough to ask after every save: it
   *  reads only notes with a `revisit` date that has come. The date can also stand in
   *  the text, where it does not count, so the header decides. */
  revisitDue(today: string): boolean {
    const dated = this.db.prepare(
      `SELECT body FROM notes_fts JOIN files ON files.id = notes_fts.rowid
       WHERE files.path NOT LIKE '%.map.md' AND files.path IN
         (SELECT source_file FROM triples WHERE lower(relation) = 'revisit' AND object BETWEEN '0' AND ?)`
    ).iterate(today) as Iterable<{ body: string }>
    for (const { body } of dated) if (isDue(readAnswer(body), today)) return true
    return false
  }

  /** The older notes worth reading again on `today`. `generated` finds the
   *  notes nobody wrote that are indexed as ordinary ones. */
  revisitNotes(today: string, generated: (path: string) => boolean): RevisitNote[] {
    const answers = new Map<string, Answer>()
    const answered = this.db.prepare(
      `SELECT files.path, body FROM notes_fts JOIN files ON files.id = notes_fts.rowid
       WHERE files.path IN (SELECT source_file FROM triples WHERE lower(relation) = 'revisit')`
    ).iterate() as Iterable<{ path: string; body: string }>
    for (const { path, body } of answered) answers.set(path, readAnswer(body))
    const rows = this.db.prepare(
      "SELECT path, title, mtime, kind FROM files WHERE path NOT LIKE '%.map.md'"
    ).all() as { path: string; title: string; mtime: number | null; kind: string }[]
    const titles = new Map(rows.map(({ path, title }) => [path, title]))
    const notes = rows.map((row) => ({
      ...row, imported: row.kind !== 'note' || generated(row.path)
    })).filter(({ path, imported }) => !imported || answers.has(path)).map(({ path, mtime, imported }) => ({
      path,
      imported,
      changed: mtime ? localDay(new Date(mtime)) : null, // 0 means unknown
      links: new Set(this.backlinksToFile(path).map((link) => link.source_file)).size,
      answer: answers.get(path) ?? null
    }))
    const text = (path: string): string => this.indexedNoteText(path) ?? ''
    // A page that was started and never written has nothing to bring back.
    return chooseNotes(notes, today, (path) => hasText(text(path))).map((note) => ({
      ...note, title: titles.get(note.path)!, preview: this.notePreview(note.path), stamp: textStamp(text(note.path))
    }))
  }

  figureSourceCandidates(query: string): string[] {
    const match = ftsMatch(query, 'AND')
    if (!match) return []
    const rows = this.db.prepare(
      `SELECT f.path FROM notes_fts JOIN files f ON f.id = notes_fts.rowid
       WHERE notes_fts MATCH ? AND f.kind = 'document' ORDER BY rank LIMIT 30`
    ).all(match) as { path: string }[]
    return rows.map((row) => row.path)
  }

  /** Read the opening prose of an indexed note without sending a whole book to the map. */
  notePreview(path: string): string {
    const row = this.db.prepare(
      'SELECT substr(body, 1, 12000) AS text FROM notes_fts JOIN files ON files.id = notes_fts.rowid WHERE files.path = ?'
    ).get(path) as { text: string } | undefined
    if (!row) return ''
    const { summary, quotes } = noteGist(row.text, 220)
    return summary || quotes[0] || ''
  }

  /** Keep the indexed body and triples on the same revision for evidence checks. */
  indexedNoteText(path: string): string | undefined {
    return (this.db.prepare(
      'SELECT body FROM notes_fts JOIN files ON files.id = notes_fts.rowid WHERE files.path = ?'
    ).get(path) as { body: string } | undefined)?.body
  }

  /** File keys and all recorded relation sources, including orphaned rows. */
  indexedPaths(): string[] {
    const rows = this.db.prepare('SELECT path FROM files UNION SELECT source_file FROM triples').all() as {
      path: string
    }[]
    return rows.map(({ path }) => path)
  }

  /** The raw {files, triples} this index contributes to a graph. Saved `.map.md`
   *  views are *views*, not knowledge, so they're excluded (see
   *  docs/state-and-scopes.md). Exposed so an overlay can compose this index with
   *  another source. */
  graphRows(): GraphRows {
    return readGraphRows(this.db)
  }

  /** The notes a confirmed `same_as::` has made one thing with `path` — the
   *  same group the map folds into one dot, minus the note itself. Only the
   *  `same_as` triples are read, not the whole store. */
  sameAs(path: string): SameAsTwin[] {
    const paths = (
      this.db
        .prepare("SELECT path FROM files WHERE path NOT LIKE '%.map.md'")
        .all() as { path: string }[]
    ).map((r) => r.path)
    const triples = this.db
      .prepare(
        `SELECT subject, relation, object, source_file, plain FROM triples
         WHERE relation = ? AND source_file NOT LIKE '%.map.md'`
      )
      .all(SAME_AS) as TripleRow[]
    return sameAsTwins(triples, paths, path, this.noteAliases()).map((p) => ({ path: p, name: noteName(p) }))
  }

  /** A slice of the knowledge graph: local depth-`d` around a focus note (by
   *  path), or the whole graph (focusPath null) capped to the busiest nodes. */
  graph(
    focusPath: string | null,
    opts?: GraphOptions
  ): GraphData {
    const { files, triples } = this.graphRows()
    return buildGraph(files, triples, focusPath, opts)
  }

  private themesWork(root: string, model: string | null): VaultThemesWork {
    const semantic = model ? { model, extension: sqliteExtensionPath(getLoadablePath(), process.resourcesPath) } : null
    return { dbPath: this.dbPath, root, semantic }
  }

  /** Suggest what an outline is missing, off the main thread. Null if stopped. */
  suggestOutline(
    root: string, model: string | null, outline: SuggestOptions, signal: AbortSignal
  ): Promise<OutlineSuggestion | null> {
    const current = model && this.vec?.matchesModel(model) ? model : null
    return runVaultThemes({ ...this.themesWork(root, current), outline }, signal)
  }

  /** Theme snapshots are read and grouped off the main thread. Retry a worker
   * that raced an index edit or vector-space change. Partial embedding progress
   * can be returned without caching it under a newer revision. */
  async vaultThemes(root: string, model: string | null, signal: AbortSignal): Promise<VaultThemesData | null> {
    while (!signal.aborted) {
      const revision = this.themesRevision
      const current = model && this.vec?.matchesModel(model) ? model : null
      const vectorRevision = current ? this.themesVectorRevision : 0
      const cached = this.themesCache
      if (cached?.model === current && cached.revision === revision && cached.vectorRevision === vectorRevision) {
        return cached.data
      }
      const data = await runVaultThemes<VaultThemesData>(this.themesWork(root, current), signal)
      if (!data || signal.aborted) return null
      if (revision !== this.themesRevision) continue
      if (!current || vectorRevision === this.themesVectorRevision) {
        this.themesCache = { model: current, revision, vectorRevision, data }
      }
      return data
    }
    return null
  }

  /** path → stored mtime for every indexed file. The vault-open scan uses it
   *  to skip re-parsing files whose on-disk mtime is unchanged (and to drop
   *  rows of files deleted while the app was closed). An mtime of 0 means
   *  "unknown" (some writers index before a stat) and never matches. */
  knownFiles(): Map<string, number> {
    const rows = this.db.prepare('SELECT path, mtime FROM files').all() as {
      path: string
      mtime: number | null
    }[]
    return new Map(rows.map((r) => [r.path, r.mtime ?? 0]))
  }

  /** Distinct note base-names (no extension) currently in the index, sorted. */
  noteNames(): string[] {
    const rows = this.db.prepare('SELECT path FROM files').all() as { path: string }[]
    const names = new Set(rows.map((r) => basename(r.path).replace(/\.md$/i, '')))
    return [...names].sort((a, b) => a.localeCompare(b))
  }

  // -------------------------------------------------------------------------
  // Talk to docs — the semantic layer. All of this is inert unless enabled.
  // -------------------------------------------------------------------------

  /** Turn on the vector layer (loads sqlite-vec, creates the chunk tables). */
  enableTalk(): void {
    if (!this.vec) this.vec = new VectorStore(this.db, () => this.documentPaths())
  }

  /** Notes that are whole converted books (`kind: document`). They stay
   *  searchable, but the semantic layer leaves them out of "related" and
   *  colour-by-meaning — see `VectorStore`'s constructor. */
  private documentPaths(): Set<string> {
    const rows = this.db.prepare("SELECT path FROM files WHERE kind = 'document'").all() as {
      path: string
    }[]
    return new Set(rows.map((r) => r.path))
  }

  get talkOn(): boolean {
    return !!this.vec
  }

  /** True once the embedding width is known (the vec table exists). */
  get talkReady(): boolean {
    return !!this.vec?.ready
  }

  get talkGeneration(): string | null {
    return this.vec?.generation ?? null
  }

  talkGenerationFor(model: string): string | null {
    return this.vec?.matchesModel(model) ? this.vec.generation : null
  }

  /** Set the embedding dimensionality (+ model id, when known) reported by the
   *  loaded model. A model change is gated exactly like a dims change — see
   *  `VectorStore.setDims` / `needsEmbeddingReset`. */
  setEmbedDims(dims: number, modelId?: string): void {
    const previous = this.vec?.generation
    this.vec?.setDims(dims, modelId)
    if (previous !== this.vec?.generation) this.themesRevision++
  }

  /** Rebuild chunks from the note revision already committed to this index. */
  chunkIndexedFile(path: string): void {
    if (!this.vec || this.vec.hasChunks(path)) return
    const row = this.db.prepare(
      'SELECT body FROM files JOIN notes_fts ON notes_fts.rowid = files.id WHERE path = ?'
    ).get(path) as { body: string } | undefined
    if (row) this.vec.chunkFile(path, row.body)
  }

  /** Has this file already been chunked? (skip re-reading from disk on enable). */
  isChunked(path: string): boolean {
    return this.vec?.hasChunks(path) ?? false
  }

  talkPending(generation: string, limit?: number): PendingChunk[] {
    if (!this.vec?.ready || generation !== this.vec.generation) return []
    return this.vec.pending(limit)
  }

  talkCounts(): { total: number; pending: number } {
    return this.vec?.counts() ?? { total: 0, pending: 0 }
  }

  putEmbeddings(generation: string, rows: { id: number; vector: Float32Array }[]): boolean {
    if (this.vec?.ready && generation === this.vec.generation) {
      if (this.vec.putEmbeddings(rows)) {
        this.themesVectorRevision++
        return true
      }
    }
    return false
  }

  /** Notes semantically similar to the focus note (for the map's "related" overlay).
   *  `minScore` drops weak matches so sparse vaults don't flag everything. */
  talkNeighbors(
    focusPath: string,
    k = 5,
    minScore = 0
  ): { path: string; name: string; score: number }[] {
    return (this.vec?.neighbors(focusPath, k, minScore) ?? []).map((n) => ({
      path: n.file,
      name: noteName(n.file),
      score: n.score
    }))
  }

  /** Every note's centroid vector by path (see `VectorStore.noteVectors`);
   *  empty when talk is off. */
  talkNoteVectors(): ReadonlyMap<string, Float32Array> {
    return this.vec?.noteVectors() ?? new Map()
  }

  /** Semantic kNN edges (by note *path*, matching the map's node ids) among
   *  `paths`, for "colour by meaning". `minScore` drops weak pairs (see
   *  `talkNeighbors`). */
  talkSemanticEdges(paths: string[], k = 4, minScore = 0): { source: string; target: string }[] {
    return (this.vec?.semanticEdges(paths, k, minScore) ?? []).map((e) => ({
      source: e.source,
      target: e.target
    }))
  }

  /** Turn the feature off and drop all embeddings + chunks (reversible — the
   *  data is derived and re-creatable by re-enabling). */
  disableTalk(): void {
    if (this.vec) {
      dropTalkTables(this.db)
      this.themesRevision++
    }
    this.vec = null
  }

  private titleOf(path: string): string {
    const row = this.db.prepare('SELECT title FROM files WHERE path = ?').get(path) as
      | { title: string | null }
      | undefined
    return row?.title || basename(path).replace(/\.md$/i, '')
  }

  /**
   * Hybrid search: fuse FTS5 (exact terms) with sqlite-vec k-NN (meaning) via
   * Reciprocal Rank Fusion. With no query vector (talk off / query not embedded
   * yet) this is just the keyword search. Hits surfaced by the vector side carry
   * `semantic: true` for the ✨ affordance. A note that also matched by word keeps
   * that snippet and passage: the vector side always has nearest chunks, however far.
   */
  talkSearch(query: string, queryVec: Float32Array | null): SearchHit[] {
    const fts = this.search(query)
    const vec = this.vec && queryVec ? this.vec.vectorHits(queryVec) : []
    if (vec.length === 0) return fts

    // Build per-file hits (vector-only files get a synthetic snippet + ✨ flag);
    // order by fusing the keyword and vector rankings (RRF).
    const hit = new Map<string, SearchHit>()
    for (const h of fts) hit.set(h.path, h)
    for (const v of vec) {
      const existing = hit.get(v.file)
      if (existing) existing.semantic = true
      else
        hit.set(v.file, {
          path: v.file,
          title: this.titleOf(v.file),
          snippet: v.text.replace(/\s+/g, ' ').trim().slice(0, 180),
          semantic: true,
          passage: chunkSource(v)
        })
    }
    return rrfRank([fts.map((h) => h.path), vec.map((v) => v.file)])
      .map((path) => hit.get(path) as SearchHit)
      .slice(0, 50)
  }

  /** Top source passages for Ask. Keyword grounding also works without Talk. */
  talkRetrieve(
    query: string,
    queryVec: Float32Array | null,
    k = 8
  ): RetrievedPassage[] {
    if (!this.vec) return this.keywordPassages(query, k)
    const vec = queryVec ? this.vec.vectorHits(queryVec, k) : []
    const fts = this.vec.chunkSearch(query, k)
    if (vec.length === 0 && fts.length === 0) return this.keywordPassages(query, k)
    const byId = new Map([...vec, ...fts].map((h) => [String(h.id), h]))
    return rrfRank([vec.map((v) => String(v.id)), fts.map((f) => String(f.id))])
      .slice(0, k)
      .map((id) => {
        const chunk = byId.get(id)!
        const { file, heading, start, end } = chunk
        return { file, heading, start, end, text: chunkSource(chunk) }
      })
  }

  private keywordPassages(query: string, k: number): RetrievedPassage[] {
    const match = ftsMatch(query, 'OR')
    if (!match) return []
    const open = `[${randomUUID()}]`
    const close = `[/${open.slice(1)}`
    const rows = this.db.prepare(
      `SELECT f.path AS file, body, highlight(notes_fts, 1, ?, ?) AS marked
       FROM notes_fts JOIN files f ON f.id = notes_fts.rowid
       WHERE notes_fts MATCH ? ORDER BY rank, f.path LIMIT ?`
    ).all(open, close, match, k) as { file: string; body: string; marked: string }[]
    const passages: RetrievedPassage[] = []
    for (const row of rows) {
      // Recover offsets from FTS's own token matches. A title-only match can
      // still supply the first nonempty body passage.
      const offsets = matchSpans(row.marked, open, close).map(({ from }) => from)
      let best: Chunk | undefined
      let bestScore = -1
      let first = 0
      let last = 0
      for (const chunk of chunkMarkdown(row.body)) {
        while (first < offsets.length && offsets[first] < chunk.start) first++
        last = Math.max(first, last)
        while (last < offsets.length && offsets[last] < chunk.end) last++
        const score = last - first
        if (score > bestScore) {
          best = chunk
          bestScore = score
        }
      }
      if (best) passages.push({ file: row.file, ...best })
    }
    return passages
  }

  stats(): { files: number; triples: number } {
    const files = (this.db.prepare('SELECT COUNT(*) AS n FROM files').get() as { n: number }).n
    const triples = (this.db.prepare('SELECT COUNT(*) AS n FROM triples').get() as { n: number }).n
    return { files, triples }
  }

  close(): void {
    this.db.close()
  }
}
