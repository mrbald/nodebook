import { wikilinkTarget } from './markdown/wikilink'

/** A property's name in a line of text: a letter of any alphabet, then letters,
 *  digits, spaces, `-` or `_`. For regular expressions with the `u` flag. */
export const FIELD_NAME = '\\p{L}[\\p{L}\\p{M}\\p{N}_ -]*'

/** One value of a property, as the index stores it. */
export interface PropertyValue {
  /** The text, or the note a `[[link]]` names. */
  text: string
  /** The value is text without `[[ ]]`, so it never means a note. */
  plain?: true
}

/** `status:: active`, or `status::` for any value. */
export interface PropertyCondition {
  property: string
  value?: PropertyValue
}

/** Which notes to find, and which of their properties to give back. */
export interface NoteQuery {
  /** All must hold. With none, no note matches. */
  conditions: PropertyCondition[]
  /** Properties to return for each note found. */
  columns: string[]
  /** The file, or a folder ending in `/`, that `[[links]]` in the conditions are read from. */
  from: string
}

export interface NoteQueryRow {
  path: string
  title: string
  /** For each condition, the values that met it. */
  matches: PropertyValue[][]
  /** For each column, every value the note has. */
  columns: PropertyValue[][]
}

/**
 * Read `key::` or `key:: value`, the way a note writes a property. Anything else
 * is null. A space, a link or the end must follow the colons, so words such as
 * `std::vector` are not a property.
 */
export function parseProperty(text: string): PropertyCondition | null {
  const colons = text.indexOf('::')
  const property = text.slice(0, Math.max(colons, 0)).trim()
  const rest = text.slice(colons + 2)
  if (!property || /[:[\]\n]/.test(property) || !/^(?:\s|\[\[|$)/.test(rest)) return null
  const value = rest.trim()
  if (!value) return { property }
  const link = /^\[\[([^[\]]+)\]\]$/.exec(value)
  const target = link && wikilinkTarget(link[1])
  return { property, value: target ? { text: target } : { text: value, plain: true } }
}

/** A value as a note writes it. */
export function writtenValue({ text, plain }: PropertyValue): string {
  return plain ? text : `[[${text}]]`
}
