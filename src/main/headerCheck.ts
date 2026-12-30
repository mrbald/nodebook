import { FAILSAFE_SCHEMA, load, Type } from 'js-yaml'
import { isDeepStrictEqual } from 'util'
import { headerLength } from '../shared/markdown/noteHeader'
import { headerProperties } from './harvest/yamlHeader'

/**
 * Nodebook changes a note's YAML header by line, so that every other byte stays.
 * A line can be part of a longer value, and this checks the result with a real
 * YAML parser instead of guessing.
 */

const inside = (content: string): string =>
  content.slice(0, headerLength(content)).split(/\r?\n/).slice(1).join('\n').replace(/\n?---[ \t]*\n?$/, '\n')

/** Every value is text here, also one with a tag, such as `!!timestamp 2025-01-01`. */
const TEXT_ONLY = FAILSAFE_SCHEMA.extend(['!', 'tag:'].flatMap((tag) =>
  (['scalar', 'sequence', 'mapping'] as const).map((kind) => new Type(tag, { kind, multi: true }))))

/** What a note's header says, with every value as text, or null if it is not YAML
 *  with properties. A note without a header says nothing. */
export function headerMeaning(content: string): Record<string, unknown> | null {
  try {
    const read = load(inside(content), { schema: TEXT_ONLY }) ?? {}
    return typeof read === 'object' && !Array.isArray(read) ? read as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** YAML reads a bare `[[Ada]]` as a list in a list. Nodebook reads it as a link. */
const isBareLink = (value: unknown): boolean =>
  Array.isArray(value) && value.length === 1 && Array.isArray(value[0])

function saysThe(value: unknown, expected: unknown): boolean {
  if (isBareLink(expected)) return isBareLink(value)
  if (Array.isArray(expected)) {
    return Array.isArray(value) && value.length === expected.length && expected.every((item, i) => saysThe(value[i], item))
  }
  if (expected && typeof expected === 'object') {
    const [a, b] = [value, expected].map((map) => Object.entries(map as Record<string, unknown> ?? {}))
    return !!value && typeof value === 'object' && a.length === b.length &&
      b.every(([key, item], i) => a[i][0] === key && saysThe(a[i][1], item))
  }
  return isDeepStrictEqual(value, expected)
}

/** No header has this word, so it shows where the new words end up. */
const STAND_IN = 'zq0nodebook0qz'

/** Whether the header still says the same when `written` stands at this place and
 *  is read as `words`: for the YAML parser and for Nodebook's own reader. */
export function headerHolds(content: string, { from, to }: { from: number; to: number }, written: string, words: string): boolean {
  const [marked, changed] = [STAND_IN, written].map((text) => content.slice(0, from) + text + content.slice(to))
  const expected = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value).replaceAll(STAND_IN, JSON.stringify(words).slice(1, -1)))
  if (!isDeepStrictEqual(headerProperties(inside(changed)), expected(headerProperties(inside(marked))))) return false
  const before = headerMeaning(marked)
  // Other programs could not read this header before either.
  if (!before) return true
  const after = headerMeaning(changed)
  return after !== null && saysThe(after, expected(before))
}
