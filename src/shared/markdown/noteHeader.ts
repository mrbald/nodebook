const KEY = /^(?:(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*|[^\s:-][^:]*(?::(?=\S)[^:]*)*):(?:\s|$)/
const HEADER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

/**
 * Whether a line tells if a header is real: true or false for the first line with
 * text, undefined for a blank line or a comment, which leave it open. A key can
 * have quotes, and colons inside it.
 */
export function startsHeader(line: string): boolean | undefined {
  return /^\s*(?:#|$)/.test(line) ? undefined : KEY.test(line)
}

/** What a header line says after its key, or null when it has none. */
export function headerValue(line: string): string | null {
  const key = KEY.exec(line)
  return key && line.slice(key[0].length)
}

/** Length of a real YAML header. A note can also open with a `---` rule. */
export function headerLength(content: string): number {
  const match = HEADER.exec(content)
  const first = match?.[1].split('\n').find((line) => startsHeader(line) !== undefined)
  return match && first && startsHeader(first) ? match[0].length : 0
}
