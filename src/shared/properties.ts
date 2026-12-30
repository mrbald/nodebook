import { wikilinkTarget } from './markdown/wikilink'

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
  const m = /^([^:[\]]+?)\s*::(?=\s|\[\[|$)\s*(.*)$/.exec(text.trim())
  if (!m) return null
  const [, property, value] = m
  if (!value) return { property }
  const link = /^\[\[([^[\]]+)\]\]$/.exec(value)
  const target = link && wikilinkTarget(link[1])
  return { property, value: target ? { text: target } : { text: value, plain: true } }
}

/** A value as a note writes it. */
export function writtenValue({ text, plain }: PropertyValue): string {
  return plain ? text : `[[${text}]]`
}
