import { headerMeaning } from './markdown/headerMeaning'
import { usualLineEnd } from './markdown/lineEnd'
import { headerLength } from './markdown/noteHeader'
import { headerProperties } from './markdown/yamlHeader'

/**
 * Which older notes to bring back, and the two header lines that keep an answer:
 *
 *   revisited: 2026-12-30     the day the reader answered
 *   revisit: 2027-02-28       the day to bring it back, or `never`
 *
 * Pure. A day is `YYYY-MM-DD` and counts in UTC, so a clock change never moves it.
 */

const SHOWN = 5
/** A note comes back after this many days, and is left alone for as long first. */
const FIRST_GAP = 30
/** About ten years. A mistyped year must not double into a date nobody can write. */
const LONGEST_GAP = 3650
const DAY_MS = 86_400_000

/** Days since 1970, or null when the text is not a real date. */
function dayNumber(text: string | null | undefined): number | null {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
  const ms = Date.parse(`${text}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(text) ? ms / DAY_MS : null
}

const dayText = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)

/** What the header says, as written. */
export interface Answer {
  revisited: string | null
  revisit: string | null
}

export function readAnswer(content: string): Answer {
  const header = content.slice(0, headerLength(content)).split(/\r?\n/)
  const values = headerProperties(header.slice(1).join('\n').replace(/(?:^|\n)---[ \t]*\n?$/, ''))
  const first = (name: string): string | null => values.find(([key]) => key.toLowerCase() === name)?.[1] ?? null
  return { revisited: first('revisited'), revisit: first('revisit') }
}

/** The next visit comes after twice the last gap, or after 30 days if there was none. */
export function nextAnswer(last: Answer, today: string, keep: boolean): Answer {
  const now = dayNumber(today)
  if (now === null) throw new Error('Invalid date')
  if (!keep) return { revisited: today, revisit: 'never' }
  const from = dayNumber(last.revisited)
  const to = dayNumber(last.revisit)
  const gap = from !== null && to !== null && to > from ? 2 * (to - from) : FIRST_GAP
  return { revisited: today, revisit: dayText(now + Math.min(gap, LONGEST_GAP)) }
}

/** Is there anything to read below the header, apart from headings? */
export const hasText = (content: string): boolean =>
  content.slice(headerLength(content)).split('\n').some((line) => line.trim() && !/^#{1,6}(?:\s|$)/.test(line))

const QUOTED = `"(?:[^"\\\\]|\\\\.)*"|'(?:[^']|'')*'`

/** Other words for a part of a note. Places count in the text before any change. */
export interface TextChange { from: number; to: number; insert: string }

/** Put a value on the line that has this key. Quotes and a comment after it stay.
 *  Null for any other line, and when the whole old value `was` is not on it. */
function setValue(line: string, key: string, value: string, was: unknown): TextChange | null {
  const m = new RegExp(
    `^((["']?)${key}\\2[ \\t]*:)(?![^ \\t\\r\\n])(?:([ \\t]+)(${QUOTED}|[^\\s#].*?)(?=[ \\t]*\\r?\\n|[ \\t]+#))?`, 'i'
  ).exec(line)
  if (!m) return null
  const [whole, name, , space, old = ''] = m
  const quoted = new RegExp(`^(?:${QUOTED})$`).test(old) ? 1 : 0
  if ((quoted ? old.slice(1, -1) : old) !== (was ?? '')) return null
  return space === undefined ? { from: name.length, to: name.length, insert: ` ${value}` }
    : { from: name.length + space.length + quoted, to: whole.length - quoted, insert: value }
}

/** Whether two headers say the same. One that contains itself is never the same. */
function same(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/**
 * What to change to keep this answer in the note's header. Null when the header is
 * one Nodebook cannot read or safely change, or has other words where a date would go.
 * A byte order mark hides the header, and a second one above it would demote it.
 */
export function answerChanges(content: string, answer: Answer): TextChange[] | null {
  if (content.startsWith('\uFEFF')) return null
  const says = headerMeaning(content)
  if (!says) return null
  const eol = usualLineEnd(content)
  const length = headerLength(content)
  // A second header above one that is there would hide its properties. The editor also
  // finds one with lines that end in `\r` alone.
  if (!length && /^---[^]*\r(?!\n)/.test(content)) return null
  if (!length && headerProperties(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:[\r\n]|$)/.exec(content)?.[1] ?? '').length) return null
  // Each line keeps its own line break.
  const lines = content.slice(0, length).split(/(?<=\n)/)
  const changes: TextChange[] = []
  let added = ''
  for (const key of ['revisited', 'revisit'] as const) {
    const value = answer[key] ?? ''
    const name = Object.keys(says).find((name) => name.toLowerCase() === key) ?? key
    const was = says[name]
    if (was && (typeof was !== 'string' || (dayNumber(was) === null && was.toLowerCase() !== 'never'))) return null
    says[name] = value
    const at = lines.findIndex((line) => new RegExp(`^(["']?)${key}\\1[ \\t]*:(?:\\s|$)`, 'i').test(line))
    if (at < 0) {
      added += `${key}: ${value}${eol}`
      continue
    }
    const change = setValue(lines[at], key, value, was)
    if (!change) return null
    const start = lines.slice(0, at).join('').length
    changes.push({ from: start + change.from, to: start + change.to, insert: change.insert })
  }
  if (added) {
    const at = length - lines[lines.length - 1].length // above the last `---`
    changes.push({ from: at, to: at, insert: length ? added : `---${eol}${added}---${eol}` })
  }
  const after = changed(content, changes)
  const kept = readAnswer(after)
  // A line can look like one of these and be part of another value. And no header is
  // read from lines that end in `\r` alone.
  return kept.revisited === answer.revisited && kept.revisit === answer.revisit && same(headerMeaning(after), says)
    ? changes : null
}

/** The text with these changes. Every other byte stays the same. */
const changed = (content: string, changes: TextChange[]): string =>
  [...changes].sort((a, b) => b.from - a.from)
    .reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), content)

/** The note with this answer in its header, or null when `answerChanges` refuses. */
export function writeAnswer(content: string, answer: Answer): string | null {
  const changes = answerChanges(content, answer)
  return changes && changed(content, changes)
}

/**
 * What to change when the reader asks for the note back, and its day in words. With
 * a day that is still to come, nothing. Null when `answerChanges` refuses.
 */
export function markNote(content: string, today: string): { changes: TextChange[]; day: string } | null {
  const last = readAnswer(content)
  const visit = dayNumber(last.revisit)
  const now = dayNumber(today)
  if (visit !== null && now !== null && visit > now) return { changes: [], day: spoken(visit, today, true) }
  const answer = nextAnswer(last, today, true)
  const changes = answerChanges(content, answer)
  return changes && { changes, day: spoken(dayNumber(answer.revisit)!, today, true) }
}

export interface OlderNote {
  path: string
  /** The day the file last changed, or null when unknown. */
  changed: string | null
  /** How many notes link to it. */
  links: number
  answer: Answer | null
  /** Made by Nodebook from a source. It comes back on its day, and is never a suggestion. */
  imported?: boolean
}

/** Whether the reader asked for the note by `today`. */
export function isDue(answer: Answer, today: string): boolean {
  const [visit, now] = [dayNumber(answer.revisit), dayNumber(today)]
  return visit !== null && now !== null && visit <= now
}

export interface ChosenNote {
  path: string
  /** The reader asked for it by now. */
  due: boolean
  why: string
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** `3 December`, or with its year when that is not this year. */
function spoken(day: number, today: string, withDay: boolean): string {
  const at = new Date(day * DAY_MS)
  return at.toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    month: 'long',
    ...(withDay ? { day: 'numeric' } : {}),
    ...(today.startsWith(dayText(day).slice(0, 4)) ? {} : { year: 'numeric' })
  })
}

/**
 * Up to five notes: those that are due, longest waiting first, then those that
 * nobody has answered for and that are at least 30 days old, most linked first.
 * Of the second kind, `worthReading` can leave out a note.
 */
export function chooseNotes(
  notes: OlderNote[], today: string, worthReading: (path: string) => boolean = () => true
): ChosenNote[] {
  const now = dayNumber(today)
  if (now === null) return []
  const due: { path: string; day: number }[] = []
  const older: { path: string; day: number; links: number }[] = []
  for (const { path, changed, links, answer, imported } of notes) {
    const visit = dayNumber(answer?.revisit)
    if (visit !== null) {
      if (visit <= now) due.push({ path, day: visit })
      continue
    }
    if (imported || answer?.revisit?.toLowerCase() === 'never') continue
    const edited = dayNumber(changed)
    if (edited === null) continue
    // A page named after a day is no older than that day.
    const day = Math.max(edited, dayNumber(/([^/\\]+)\.md$/i.exec(path)?.[1]) ?? edited)
    if (now - day >= FIRST_GAP) older.push({ path, day, links })
  }
  due.sort((a, b) => a.day - b.day || byText(a.path, b.path))
  older.sort((a, b) => b.links - a.links || a.day - b.day || byText(a.path, b.path))
  const chosen: ChosenNote[] = due.slice(0, SHOWN).map(({ path, day }) => ({
    path, due: true, why: day === now ? 'due today' : `due since ${spoken(day, today, true)}`
  }))
  for (const { path, day, links } of older) {
    if (chosen.length >= SHOWN) break
    if (!worthReading(path)) continue
    chosen.push({
      path,
      due: false,
      why: links === 1 ? '1 note links here' : links ? `${links} notes link here`
        : `not changed since ${spoken(day, today, false)}`
    })
  }
  return chosen
}
