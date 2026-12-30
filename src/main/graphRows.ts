import type Database from 'better-sqlite3'
import type { FileRow, GraphRows } from './graph'

/**
 * SQL for a row `t` whose value was written without `[[ ]]`, such as
 * `status: draft`. It is text, even when a note has that name. Harvest records
 * every link as `links_to` as well, so a field with no such row is plain.
 */
export const PLAIN_VALUE = `(t.relation <> 'links_to' AND NOT EXISTS (
  SELECT 1 FROM triples l
  WHERE l.source_file = t.source_file AND l.relation = 'links_to' AND l.object = t.object))`

/** Saved `.map.md` views describe a projection, not its knowledge rows. */
export function readGraphRows(db: Database.Database): GraphRows {
  const rows = db.prepare("SELECT path, title, kind, aliases FROM files WHERE path NOT LIKE '%.map.md'")
    .all() as (Omit<FileRow, 'aliases'> & { aliases: string | null })[]
  const files = rows.map(({ aliases, ...row }): FileRow =>
    aliases ? { ...row, aliases: JSON.parse(aliases) as string[] } : row)
  const triples = db.prepare(
    `SELECT subject, relation, object, source_file, ${PLAIN_VALUE} AS plain
     FROM triples t WHERE source_file NOT LIKE '%.map.md'`
  ).all() as GraphRows['triples']
  return { files, triples }
}
