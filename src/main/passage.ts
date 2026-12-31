import { randomUUID } from 'crypto'
import type Database from 'better-sqlite3'
import { titleHeading } from './harvest'
import { ftsTerms } from './rag/store'

/** A part of a note's text. */
interface Span { from: number; to: number }
interface Match extends Span { term: string }
/** Matches near each other, and how many words of the query they have. */
interface Group extends Span { terms: number }

/** How many characters of the note a result shows. */
const LENGTH = 80
/** A small part of a note that ends with a whole word, however long that is. */
const PIECE = /[^]{1,500}(?![\p{L}\p{N}\p{M}\p{Co}])|[^]{500}[\p{L}\p{N}\p{M}\p{Co}]*/guy

/** The matches in a text from SQLite's `highlight()`, as places in the text without the marks. */
export function matchSpans(marked: string, open: string, close: string): Span[] {
  const spans: Span[] = []
  let removed = 0
  for (let at = marked.indexOf(open); at !== -1; at = marked.indexOf(open, at)) {
    const end = marked.indexOf(close, at + open.length)
    if (end === -1) break
    spans.push({ from: at - removed, to: end - removed - open.length })
    removed += open.length + close.length
    at = end + close.length
  }
  return spans
}

/** The matches within LENGTH that have the most words of the query, and the first of these. */
function bestGroup(matches: Match[]): Group | undefined {
  const near = new Map<string, number>()
  let best: Group | undefined
  let first = 0
  matches.forEach(({ to, term }, last) => {
    near.set(term, (near.get(term) ?? 0) + 1)
    for (; first < last && to - matches[first].from > LENGTH; first++) {
      const left = near.get(matches[first].term)! - 1
      if (left) near.set(matches[first].term, left)
      else near.delete(matches[first].term)
    }
    if (near.size > (best?.terms ?? 0)) best = { from: matches[first].from, to, terms: near.size }
  })
  return best
}

/** The group with the text around it, cut between words where there are spaces. */
function around(body: string, group: Span): Span {
  const spare = Math.max(0, LENGTH - group.to + group.from)
  let from = Math.max(0, Math.min(group.from - (spare >> 1), body.length - LENGTH))
  let to = Math.min(body.length, Math.max(group.to, from + LENGTH))
  if (from > 0 && /\S/.test(body[from - 1])) {
    const space = body.slice(from, group.from).search(/\s/)
    if (space >= 0) from += space
    else if (/[\uDC00-\uDFFF]/.test(body[from])) from++
  }
  if (to < body.length && /\S/.test(body[to])) {
    const space = /\s\S*$/.exec(body.slice(group.to, to))
    if (space) to = group.to + space.index
    else if (/[\uDC00-\uDFFF]/.test(body[to])) to--
  }
  const text = body.slice(from, to)
  return { from: to - text.trimStart().length, to: from + text.trimEnd().length }
}

/**
 * Finds the few words of a note to show for a search. `snippet` shows them with the
 * matches in `<mark>`, and `passage` is their exact text. There is no passage if only
 * the title matches.
 *
 * SQLite says what matches. It does so in small pieces of the note, in a temporary
 * table: over a whole note, its `highlight()` and `snippet()` take seconds for a word
 * that a long note repeats. Call `close` after the last note.
 */
export function passageFinder(db: Database.Database, query: string) {
  const terms = [...new Set(ftsTerms(query))]
  const id = randomUUID()
  const [open, close] = [`[${id}]`, `[/${id}]`]
  db.exec('CREATE VIRTUAL TABLE temp.pieces USING fts5(text)')
  const add = db.prepare('INSERT INTO temp.pieces (rowid, text) VALUES (?, ?)')
  const search = db.prepare(`SELECT rowid, highlight(pieces, 0, ?, ?) AS marked
    FROM temp.pieces WHERE pieces MATCH ? AND rowid >= ?`)
  let row = 0

  return {
    find(body: string, title: string): { snippet: string; passage?: string } {
      const heading = titleHeading(body, title)
      const matches: Match[] = []
      let group: Group | undefined
      let read = 0
      // Most notes answer near the start, so read twice as much each time.
      for (let size = 1 << 15; read < body.length && group?.terms !== terms.length; size *= 2) {
        const starts = new Map<number, number>()
        const firstRow = row + 1
        PIECE.lastIndex = read
        for (const end = read + size; read < Math.min(end, body.length);) {
          const [text] = PIECE.exec(body)!
          add.run(++row, text)
          starts.set(row, read)
          read += text.length
        }
        for (const term of terms) {
          for (const { rowid, marked } of search.all(open, close, term, firstRow) as { rowid: number; marked: string }[]) {
            const start = starts.get(rowid)!
            for (const { from, to } of matchSpans(marked, open, close)) matches.push({ from: start + from, to: start + to, term })
          }
        }
        matches.sort((a, b) => a.from - b.from)
        group = bestGroup(heading
          ? matches.filter(({ from }) => from < heading.from || from >= heading.to)
          : matches)
      }

      const { from, to } = around(body, group ?? matches[0] ?? { from: 0, to: 0 })
      let snippet = from ? '…' : ''
      let done = from
      for (const match of matches) {
        // Two words of the query can match the same word of the note.
        if (match.from < done || match.to > to) continue
        snippet += `${body.slice(done, match.from)}<mark>${body.slice(match.from, match.to)}</mark>`
        done = match.to
      }
      snippet += body.slice(done, to) + (to < body.length ? '…' : '')
      return group ? { snippet, passage: body.slice(from, to) } : { snippet }
    },
    close: () => { db.exec('DROP TABLE temp.pieces') }
  }
}
