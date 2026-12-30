const HEADER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

/** Length of a real YAML header. A note can also open with a `---` rule. */
export function headerLength(content: string): number {
  const match = HEADER.exec(content)
  const first = match?.[1].split('\n').find((line) => line.trim() && !line.startsWith('#'))
  return match && first && /^[^\s:-][^:]*:(?:\s|$)/.test(first) ? match[0].length : 0
}
