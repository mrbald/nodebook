const KEY = /^(?:(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*|[^\s:-][^:]*(?::(?=\S)[^:]*)*):(?:\s|$)/
/** The lines between two `---` lines at the top. Spaces after the dashes do not count. */
export const HEADER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/**
 * Whether a line tells if a header is real: true or false for the first line with
 * text, undefined for a blank line or a comment, which leave it open. A key can
 * have quotes, and colons inside it.
 */
export function startsHeader(line: string): boolean | undefined {
  return /^\s*(?:#|$)/.test(line) ? undefined : KEY.test(line)
}

/** Length of a real YAML header. A note can also open with a `---` rule. */
export function headerLength(content: string): number {
  const match = HEADER.exec(content)
  const first = match?.[1].split('\n').find((line) => startsHeader(line) !== undefined)
  return match && first && startsHeader(first) ? match[0].length : 0
}
