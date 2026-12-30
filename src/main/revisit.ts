import { createHash } from 'node:crypto'
import { headerLength, headerValue } from '../shared/markdown/noteHeader'
import { headerProperties } from './harvest/yamlHeader'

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
  const close = header.lastIndexOf('---')
  const values = headerProperties(header.slice(1, Math.max(close, 1)).join('\n'))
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

/** Tells whether a note is still the text that the reader was shown. */
export const textStamp = (content: string): string => createHash('sha256').update(content).digest('hex')

/** Is there anything to read below the header, apart from headings? */
export const hasText = (content: string): boolean =>
  content.slice(headerLength(content)).split('\n').some((line) => line.trim() && !/^#{1,6}(?:\s|$)/.test(line))

const QUOTED = `"(?:[^"\\\\]|\\\\.)*"|'(?:[^']|'')*'`

/** Put a value on the line that has this key, or null for any other line. Quotes
 *  and a comment after the value stay. */
function setValue(line: string, key: string, value: string): string | null {
  const m = new RegExp(
    `^((["']?)${key}\\2[ \\t]*:)(?![^ \\t\\r\\n])(?:([ \\t]+)(${QUOTED}|[^\\s#].*?)(?=[ \\t]*\\r?\\n|[ \\t]+#))?`, 'i'
  ).exec(line)
  if (!m) return null
  const [whole, name, , space = ' ', old = ''] = m
  if (/^[&*!|>%@`[{]/.test(old)) return null // More than a plain value, and other lines may need it.
  const quote = new RegExp(`^(?:${QUOTED})$`).test(old) ? old[0] : ''
  return `${name}${space}${quote}${value}${quote}${line.slice(whole.length)}`
}

/** A value that goes on below its line. What follows can look like a key and be text. */
const goesOn = (line: string): boolean => {
  const text = line.trim().replace(/^(?:-[ \t]+)+/, '')
  const value = (headerValue(text) ?? text).trim()
  if (!/^["'[{]/.test(value)) return false
  return /^["']/.test(value) ? !new RegExp(`^(?:${QUOTED})[ \\t]*(?:#.*)?$`).test(value) : !/[\]}](?:[ \t]+#.*)?$/.test(value)
}

/**
 * The note with this answer in its header. Every other byte stays the same. Null
 * when the header is one Nodebook cannot read or safely change.
 * A byte order mark hides the header, and a second one above it would demote it.
 */
export function writeAnswer(content: string, answer: Answer): string | null {
  if (content.startsWith('\uFEFF')) return null
  const eol = /\r?\n/.exec(content)?.[0] ?? '\n'
  const length = headerLength(content)
  // A second header above one that is there would hide its properties.
  if (!length && headerProperties(/^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? '').length) return null
  // Each line keeps its own line break.
  const lines = length ? content.slice(0, length).split(/(?<=\n)/) : [`---${eol}`, `---${eol}`]
  for (const key of ['revisited', 'revisit'] as const) {
    const value = answer[key] ?? ''
    const at = lines.findIndex((line) => new RegExp(`^(["']?)${key}\\1[ \\t]*:(?:\\s|$)`, 'i').test(line))
    if (at < 0) {
      lines.splice(-1, 0, `${key}: ${value}${eol}`)
      continue
    }
    // A value can also start or go on below the line of its key.
    const several = lines.slice(0, at + 1).some(goesOn) || /^[ \t]+[^\s#]/.test(lines[at + 1])
    const line = several ? null : setValue(lines[at], key, value)
    if (line === null) return null
    lines[at] = line
  }
  const after = lines.join('') + content.slice(length)
  const kept = readAnswer(after)
  return kept.revisited === answer.revisited && kept.revisit === answer.revisit ? after : null
}

export interface OlderNote {
  path: string
  /** The day the file last changed, or null when unknown. */
  changed: string | null
  /** How many notes link to it. */
  links: number
  answer: Answer | null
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
  for (const { path, changed, links, answer } of notes) {
    const visit = dayNumber(answer?.revisit)
    if (visit !== null) {
      if (visit <= now) due.push({ path, day: visit })
      continue
    }
    if (answer?.revisit?.toLowerCase() === 'never') continue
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
