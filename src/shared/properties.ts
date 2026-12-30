import { wikilinkTarget } from './markdown/wikilink'

/** Can a line of text name a property like this? A letter of any alphabet comes
 *  first, then letters, digits, spaces, `-` or `_`. */
export const isFieldName = (name: string): boolean => /^\p{L}[\p{L}\p{M}\p{N}_ -]*$/u.test(name)

/** A line that starts with `key::`, also inside a `>` quote. `at` is where the colons are. */
export function readField(line: string): { name: string; value: string; at: number } | null {
  const at = line.indexOf('::')
  if (at < 0) return null
  const name = line.slice(0, at).replace(/^[ \t>]+/, '').trimEnd()
  return isFieldName(name) ? { name, value: line.slice(at + 2).trim(), at } : null
}

/** One value of a property, as the index stores it. */
export interface PropertyValue {
  /** The text, or the note a `[[link]]` names. */
  text: string
  /** The value is text without `[[ ]]`, so it never means a note. */
  plain?: true
}

/** A value in a column. A link also has the path of the note it leads to, read
 *  from the row's note, or no path when that note does not exist. */
export interface ColumnValue extends PropertyValue {
  path?: string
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
  columns: ColumnValue[][]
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
