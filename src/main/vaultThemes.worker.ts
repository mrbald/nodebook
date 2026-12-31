import Database from 'better-sqlite3'
import { parentPort, workerData } from 'node:worker_threads'
import type { GraphRows } from './graph'
import { readGraphRows } from './graphRows'
import { suggestOutline, type SuggestOptions } from './outlineSuggest'
import { readNoteVectors } from './rag/store'
import { projectVaultThemes } from './vaultThemes'

interface IndexFile {
  dbPath: string
  semantic: { model: string; extension: string } | null
}

/** Notes come from an index file, or as rows for a book that is not merged:
 * its index can be in memory only, or be deleted at any moment. */
export type VaultThemesWork = (IndexFile | { rows: GraphRows }) & {
  root: string
  /** Suggest an outline instead of finding themes. Both need the same notes. */
  outline?: SuggestOptions
}

function readIndex({ dbPath, semantic }: IndexFile): { graph: GraphRows; vectors: ReadonlyMap<string, Float32Array> } {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    if (semantic) db.loadExtension(semantic.extension)
    return db.transaction(() => {
      const graph = readGraphRows(db)
      // Both rows and centroids come from the same committed WAL snapshot. A
      // model reset or disable may have landed before this reader first ran.
      const vectorTable = semantic && db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'chunk_vec'").get()
      const model = vectorTable && db.prepare("SELECT v FROM talk_meta WHERE k = 'model'").pluck().get()
      const docs = new Set(graph.files.filter(({ kind }) => kind === 'document').map(({ path }) => path))
      const vectors = semantic && model === semantic.model ? readNoteVectors(db, docs) : new Map()
      return { graph, vectors }
    })()
  } finally {
    db.close()
  }
}

const work = workerData as VaultThemesWork
const { graph, vectors } = 'rows' in work ? { graph: work.rows, vectors: new Map() } : readIndex(work)
parentPort?.postMessage('read')
parentPort?.postMessage({
  data: work.outline
    ? suggestOutline(work.root, graph, vectors, work.outline)
    : projectVaultThemes(work.root, graph, vectors)
})
