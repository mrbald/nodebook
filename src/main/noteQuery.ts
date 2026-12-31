import type Database from 'better-sqlite3'
import type { targetResolver } from '../shared/markdown/resolveTarget'
import type { ColumnValue, NoteQuery, NoteQueryRow, PropertyCondition, PropertyValue } from '../shared/properties'

/** Compare without case, so that `ß` and `ẞ` also equal `SS`. macOS may store an accent as a separate character. */
const fold = (text: string): string => text.normalize('NFC').toLowerCase().toUpperCase().toLowerCase()

/**
 * The notes whose properties meet every condition, by path. Generated notes
 * count, and saved `.map.md` views do not. A converted document has only the dates
 * of Revisit Notes, so nothing else finds it.
 *
 * A `[[link]]` condition holds when both links lead to the same note, whatever
 * name each one uses. A link to a note that does not exist yet compares by its
 * written name. An alias that several notes claim names none of them.
 */
export function queryNotes(
  db: Database.Database,
  resolver: () => ReturnType<typeof targetResolver>,
  { conditions, columns, from }: NoteQuery
): NoteQueryRow[] {
  if (!conditions.length) return []

  // SQLite folds only ASCII, so find each name's spellings here.
  const spellings = new Map<string, string[]>()
  for (const name of db.prepare('SELECT DISTINCT relation FROM triples').pluck().iterate() as Iterable<string>) {
    const key = fold(name)
    spellings.set(key, [...(spellings.get(key) ?? []), name])
  }
  const byProperty = new Map<string, Map<string, PropertyValue[]>>()
  const valuesOf = (property: string): Map<string, PropertyValue[]> => {
    const key = fold(property)
    let byNote = byProperty.get(key)
    if (!byNote) byProperty.set(key, (byNote = readValues(db, spellings.get(key) ?? [])))
    return byNote
  }

  let resolve: ReturnType<typeof targetResolver> | null = null
  const destination = (text: string, source: string): string | null => {
    const { id, key, sharedAlias } = (resolve ??= resolver())(text, source)
    return sharedAlias ? null : id.startsWith('ghost:') ? `ghost:${key}` : id
  }
  const test = ({ value }: PropertyCondition): ((found: PropertyValue, path: string) => boolean) => {
    if (!value) return () => true
    if (value.plain) {
      const wanted = fold(value.text)
      return (found) => !!found.plain && fold(found.text) === wanted
    }
    const wanted = destination(value.text, from)
    return (found, path) => wanted !== null && !found.plain && destination(found.text, path) === wanted
  }
  // A click on a link that several notes claim opens the same one everywhere.
  const shownValue = (value: PropertyValue, source: string): ColumnValue => {
    if (value.plain) return value
    const { id } = (resolve ??= resolver())(value.text, source)
    return id.startsWith('ghost:') ? value : { ...value, path: id }
  }
  const tests = conditions.map((condition) => ({ values: valuesOf(condition.property), holds: test(condition) }))
  const shown = columns.map(valuesOf)

  const notes = db.prepare(
    "SELECT path, title FROM files WHERE path NOT LIKE '%.map.md' ORDER BY path"
  ).all() as { path: string; title: string }[]
  const rows: NoteQueryRow[] = []
  for (const { path, title } of notes) {
    const matches: PropertyValue[][] = []
    for (const { values, holds } of tests) {
      const met = values.get(path)?.filter((value) => holds(value, path))
      if (!met?.length) break
      matches.push(met)
    }
    if (matches.length < tests.length) continue
    rows.push({ path, title, matches, columns: shown.map((values) => (values.get(path) ?? []).map((value) => shownValue(value, path))) })
  }
  return rows
}

/** Each note's values for one property, in the order the index read them. */
function readValues(db: Database.Database, names: string[]): Map<string, PropertyValue[]> {
  const byNote = new Map<string, PropertyValue[]>()
  const seen = new Set<string>()
  const rows = db.prepare(
    `SELECT source_file, object, plain FROM triples
     WHERE relation IN (${names.map(() => '?').join()}) ORDER BY rowid`
  ).iterate(...names) as Iterable<{ source_file: string; object: string; plain: 0 | 1 }>
  for (const { source_file, object, plain } of rows) {
    // A note can say the same thing in its header and its text.
    const once = `${source_file}\0${plain}${object}`
    if (seen.has(once)) continue
    seen.add(once)
    const value: PropertyValue = plain ? { text: object, plain: true } : { text: object }
    const values = byNote.get(source_file)
    if (values) values.push(value)
    else byNote.set(source_file, [value])
  }
  return byNote
}
