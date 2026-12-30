import MarkdownIt from 'markdown-it'
import type { NoteList } from '@shared/noteList'
import { linkText } from '@shared/markdown/linkText'
import type { targetResolver } from '@shared/markdown/resolveTarget'
import { parseProperty, type ColumnValue, type NoteQuery, type NoteQueryRow } from '@shared/properties'
import { compareNoteNames } from './compareNoteNames'

const { escapeHtml } = new MarkdownIt().utils

/** The notes a `list` block found, or why there are none to show. */
export type ListAnswer = NoteQueryRow[] | 'waiting' | 'failed'

/** More rows than this would make the page slow to draw and long to read. */
const MOST_ROWS = 500

/** What to ask the index for a list in the note at `from`, or null when no
 *  condition can be read. The property it sorts by comes last. */
export function listQuery({ conditions, columns, sort }: NoteList, from: string): NoteQuery | null {
  if (!conditions.length) return null
  return { conditions, columns: sort ? [...columns, sort.property] : columns, from }
}

/** A search as a list for the note at `file`. The search box reads a link from the
 *  top of the vault, so one that means another note there is spelled out. A link
 *  among other words is only text to a search, so it stays. */
export function searchFor(
  search: string, file: string, root: string, resolve: ReturnType<typeof targetResolver>
): string {
  const value = parseProperty(search)?.value
  if (!value || value.plain) return search
  const { id, sharedAlias } = resolve(value.text, `${root}/`)
  if (id.startsWith('ghost:') || sharedAlias || resolve(value.text, file).id === id) return search
  const spelled = linkText(id, file, root, resolve)
  const at = search.indexOf(value.text, search.indexOf('[['))
  return spelled ? search.slice(0, at) + spelled + search.slice(at + value.text.length) : search
}

/** Ask the index, and say so when it cannot answer. */
export const askIndex = (query: NoteQuery): Promise<ListAnswer> =>
  window.nodebook.queryNotes(query).catch((err) => {
    console.error('[list] Could not read the index', err)
    return 'failed' as const
  })

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i
const ISO_DATE = /^\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01])(?:[T ]\d{2}:\d{2}\S*)?)?$/

/** Numbers come before dates, and dates before other text. */
type SortKey = [kind: 0, value: number] | [kind: 1 | 2, value: string]

function sortKey(values: ColumnValue[] = []): SortKey | null {
  const text = values[0]?.text
  if (!text) return null
  return NUMBER.test(text) ? [0, Number(text)] : ISO_DATE.test(text) ? [1, text] : [2, text]
}

function compareKeys([kindA, a]: SortKey, [kindB, b]: SortKey): number {
  if (kindA !== kindB) return kindA - kindB
  if (kindA === 2) return compareNoteNames(a as string, b as string)
  return a < b ? -1 : a > b ? 1 : 0
}

/** The rows in order. A list without a sort goes by note name. A note without
 *  the property comes last in both directions. */
export function sortRows(rows: NoteQueryRow[], sort: NoteList['sort']): NoteQueryRow[] {
  return rows
    .map((row) => ({ row, key: sort ? sortKey(row.columns.at(-1)) : null }))
    .sort((a, b) =>
      Number(!a.key) - Number(!b.key) ||
      (a.key && b.key ? compareKeys(a.key, b.key) * (sort?.down ? -1 : 1) : 0) ||
      compareNoteNames(a.row.title, b.row.title) || compareNoteNames(a.row.path, b.row.path))
    .map(({ row }) => row)
}

const noteLink = (path: string, text: string): string =>
  `<a class="wikilink" data-link="${escapeHtml(path)}" title="${escapeHtml(path)}">${escapeHtml(text)}</a>`

function cellHtml({ text, plain, path }: ColumnValue): string {
  if (path) return noteLink(path, text)
  return plain ? escapeHtml(text) : `<span class="note-list-missing" title="This note does not exist yet">${escapeHtml(text)}</span>`
}

/**
 * A `list` block as the reader sees it, on screen and on paper. Every word that
 * comes from a note is escaped. A link carries the path of its note.
 */
export function listHtml(list: NoteList, answer: ListAnswer): string {
  const out: string[] = []
  const say = (html: string): number => out.push(`<p class="note-list-message">${html}</p>`)

  if (!list.conditions.length) say('This list needs a line that says which notes to show, such as <code>status:: active</code>.')
  else if (answer === 'waiting') say('Finding notes…')
  else if (answer === 'failed') say('This list could not be read. Its notes are not shown here.')
  else if (!answer.length) say('No notes match.')
  else {
    const row = (cells: string[], tag: string): string => `<tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join('')}</tr>`
    const rows = sortRows(answer, list.sort).slice(0, MOST_ROWS).map(({ path, title, columns }) => row([
      noteLink(path, title),
      ...list.columns.map((_, i) => columns[i].map((value) => `<div>${cellHtml(value)}</div>`).join(''))
    ], 'td'))
    out.push(`<table><thead>${row(['Note', ...list.columns.map(escapeHtml)], 'th')}</thead><tbody>${rows.join('')}</tbody></table>`)
    if (answer.length > MOST_ROWS) say(`Showing the first ${MOST_ROWS} of ${answer.length} notes.`)
  }
  if (list.unread.length) {
    say(`This list cannot read ${list.unread.length > 1 ? 'these lines' : 'this line'}: ` +
      list.unread.map((line) => `<code>${escapeHtml(line)}</code>`).join(', '))
  }
  return out.join('')
}
