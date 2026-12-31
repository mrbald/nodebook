/** The line end that most lines of a text have, which a new line in it gets too. */
export function usualLineEnd(text: string): '\n' | '\r\n' | '\r' {
  const counts = { '\n': 0, '\r\n': 0, '\r': 0 }
  for (const [end] of text.matchAll(/\r\n?|\n/g)) counts[end as keyof typeof counts]++
  return (['\n', '\r\n', '\r'] as const).reduce((best, end) => counts[end] > counts[best] ? end : best)
}
