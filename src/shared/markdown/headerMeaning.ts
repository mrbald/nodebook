import { FAILSAFE_SCHEMA, load, Type } from 'js-yaml'
import { headerLength } from './noteHeader'

/** The lines of a note's header, without the two `---`. */
export const insideHeader = (content: string): string =>
  content.slice(0, headerLength(content)).split(/\r?\n/).slice(1).join('\n').replace(/\n?---[ \t]*\n?$/, '\n')

/** Every value is text here, also one with a tag, such as `!!timestamp 2025-01-01`. */
const TEXT_ONLY = FAILSAFE_SCHEMA.extend(['!', 'tag:'].flatMap((tag) =>
  (['scalar', 'sequence', 'mapping'] as const).map((kind) => new Type(tag, { kind, multi: true }))))

/** What a note's header says, with every value as text, or null if it is not YAML
 *  with properties. A note without a header says nothing. */
export function headerMeaning(content: string): Record<string, unknown> | null {
  try {
    const read = load(insideHeader(content), { schema: TEXT_ONLY }) ?? {}
    return typeof read === 'object' && !Array.isArray(read) ? read as Record<string, unknown> : null
  } catch {
    return null
  }
}
