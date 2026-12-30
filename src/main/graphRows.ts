import type Database from 'better-sqlite3'
import type { FileRow, GraphRows } from './graph'

/** Saved `.map.md` views describe a projection, not its knowledge rows. */
export function readGraphRows(db: Database.Database): GraphRows {
  const rows = db.prepare("SELECT path, title, kind, aliases FROM files WHERE path NOT LIKE '%.map.md'")
    .all() as (Omit<FileRow, 'aliases'> & { aliases: string | null })[]
  const files = rows.map(({ aliases, ...row }): FileRow =>
    aliases ? { ...row, aliases: JSON.parse(aliases) as string[] } : row)
  // The days a note was and will be read again say nothing about what it means.
  const triples = db.prepare(
    `SELECT subject, relation, object, source_file, plain FROM triples
     WHERE source_file NOT LIKE '%.map.md' AND NOT (plain AND lower(relation) IN ('revisited', 'revisit'))`
  ).all() as GraphRows['triples']
  return { files, triples }
}
