import { isDeepStrictEqual } from 'util'
import { headerMeaning, insideHeader } from '../shared/markdown/headerMeaning'
import { headerProperties } from '../shared/markdown/yamlHeader'
export { headerMeaning }

/**
 * Nodebook changes a note's YAML header by line, so that every other byte stays.
 * A line can be part of a longer value, and this checks the result with a real
 * YAML parser instead of guessing.
 */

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
  if (!isDeepStrictEqual(headerProperties(insideHeader(changed)), expected(headerProperties(insideHeader(marked))))) return false
  const before = headerMeaning(marked)
  // Other programs could not read this header before either.
  if (!before) return true
  const after = headerMeaning(changed)
  return after !== null && saysThe(after, expected(before))
}
