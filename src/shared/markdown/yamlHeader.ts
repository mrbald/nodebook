/**
 * Reads the properties of an ordinary note's YAML header. This is a small
 * subset, not a YAML parser:
 *
 *   key: value        plain, "double" or 'single' quoted
 *   key: [a, "b"]     a list on one line
 *   key:              a list with one item per line, indented or not
 *     - item
 *   key: [[Note]]     a link; Obsidian writes it quoted
 *
 * A key can have a colon inside, as in `dc:title: x`.
 * Anything else (nested maps, block text, multi-line values, anchors, broken
 * lines) is skipped, and the rest of the header is still read. Nothing throws
 * and nothing is written back.
 */

const QUOTED = `"(?:[^"\\\\]|\\\\.)*"|'(?:[^']|'')*'`
const KEY = new RegExp(`^(${QUOTED}|[^\\s#"'[\\]{}&*!|>%@\`,?-][^:]*(?::(?=\\S)[^:]*)*):(?:[ \\t]+(.*))?$`)
const ITEM = /^([ \t]*)-(?:[ \t]+(.*))?$/
const LINK = /^\[\[[^[\]]+\]\]$/
const COMMENT = /^\s*#/
/** One item of `[a, "b"]` up to its `,` or `]`: quoted or link, else plain. */
const FLOW_ITEM = new RegExp(
  `[ \\t]*(?:(${QUOTED}|\\[\\[[^[\\]]+\\]\\])[ \\t]*|([^\\s,[\\]{}"'][^,[\\]{}]*))?([,\\]])`, 'y'
)

/** Unquoted text, or null when YAML would read it as something other than text. */
function plain(text: string): string | null {
  const value = text.trim()
  if (/^(?:~|null)?$/.test(value)) return null
  // Reserved first characters, a nested list, or `a: b` (a nested map).
  return /^[[\]{}&*!|>%@`"',]|^[?-](?:\s|$)|:(?:\s|$)/.test(value) ? null : value
}

function scalar(text: string): string | null {
  const value = text.trim()
  if (LINK.test(value)) return value
  const quoted = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)')(?:[ \t]+#.*)?$/.exec(value)
  if (!quoted) return plain(value.replace(/(?:^|[ \t])#.*$/, ''))
  if (quoted[2] !== undefined) return quoted[2].replace(/''/g, "'").trim() || null
  try {
    return (JSON.parse(`"${quoted[1]}"`) as string).trim() || null
  } catch {
    return null
  }
}

function flowList(text: string): (string | null)[] {
  const items: (string | null)[] = []
  FLOW_ITEM.lastIndex = 1 // each match starts where the last one ended
  for (;;) {
    const m = FLOW_ITEM.exec(text)
    if (!m) return []
    // A `#` right after `[` or `,` is a tag someone typed, not a comment.
    items.push(m[1] ? scalar(m[1]) : plain(m[2] ?? ''))
    if (m[3] === ']') break
  }
  return /^(?:[ \t]+#.*)?$/.test(text.slice(FLOW_ITEM.lastIndex)) ? items : []
}

function blockList(lines: string[]): (string | null)[] {
  const items = lines.map((line) => ITEM.exec(line))
  // Mixed indents mean a nested or continued item: too much for this reader.
  return items.every((m) => m && m[1] === items[0]![1]) ? items.map((m) => scalar(m![2] ?? '')) : []
}

/** `[key, value]` for every value the header gives, lists flattened, in order. */
export function headerProperties(header: string): [string, string][] {
  const lines = header.split(/\r?\n/).filter((line) => !COMMENT.test(line))
  // A note may open with a `---` rule and prose. A header opens with a key.
  if (!KEY.test(lines[0] ?? '')) return []

  const entries: { key: string | null; inline: string; below: string[] }[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    const m = KEY.exec(line)
    if (m) entries.push({ key: scalar(m[1]), inline: (m[2] ?? '').replace(/^#.*$/, '').trim(), below: [] })
    else if (/^[ \t]|^-(?:[ \t]|$)/.test(line)) entries.at(-1)!.below.push(line)
    else entries.push({ key: null, inline: '', below: [] }) // broken line: drop it and what it owns
  }

  return entries.flatMap(({ key, inline, below }) => {
    if (key === null) return []
    const values = below.length
      ? inline ? [] : blockList(below)
      : inline.startsWith('[') && !LINK.test(inline) ? flowList(inline) : [scalar(inline)]
    return values.filter((value) => value !== null).map((value): [string, string] => [key, value])
  })
}
