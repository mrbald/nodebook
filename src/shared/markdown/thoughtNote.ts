import { linkable, spellings } from './linkText'
import { editorText, noteParser } from './noteParser'
import type { targetResolver } from './resolveTarget'
import { readField } from '../properties'

/**
 * The text of a new note that quotes a passage of another one. Its header is the
 * `source:` and `cite:` of any other note with sources. The quote in the header is
 * the evidence and has the exact characters of the file. The one in the body is
 * there to read.
 */

/** What a quoted paragraph can have in it and still be only text. */
const IN_TEXT = new Set([
  'Emphasis', 'EmphasisMark', 'StrongEmphasis', 'Strikethrough', 'StrikethroughMark', 'InlineCode', 'CodeMark', 'Escape',
  'Entity', 'HardBreak', 'Link', 'LinkMark', 'LinkTitle', 'LinkLabel', 'Autolink', 'URL', 'HTMLTag', 'Comment',
  'ProcessingInstruction'
])
const TEXT = new Set([...IN_TEXT, 'Document', 'Blockquote', 'QuoteMark', 'Paragraph'])

/** Other addresses lead to a file from where the source is. */
const WEB = /^<?(?:https?|mailto):/i

type Tree = ReturnType<typeof noteParser.parse>

/** The bold, code, links and so on that touch the part from `from` to `to`, each with
 *  where it starts and ends. `place` gets those places in the order of the text. */
function formats(tree: Tree, from: number, to: number, place: (at: number) => number): string {
  const found: (string | number)[] = []
  const counts = (node: { name: string; from: number; to: number }): boolean =>
    IN_TEXT.has(node.name) && node.from < to && node.to > from
  tree.iterate({
    from, to,
    enter: (node) => { if (counts(node)) found.push(node.name, place(node.from)) },
    leave: (node) => { if (counts(node)) found.push(place(node.to)) }
  })
  return found.join(' ')
}

/** Whether these lines, which start at `from` in the source, are one paragraph of a
 *  quote for the editor and the index, without a link to a note, a property or a block
 *  such as a heading. Its bold, code and links must be those of the source: a part of
 *  `2**x**3` that lost its backticks would get bold text. */
function isText(lines: string[], source: Tree, from: number): boolean {
  let quotes = 0
  let text = true
  const quote = quoted(lines)
  const tree = noteParser.parse(quote)
  tree.iterate({
    enter: ({ name, node }) => {
      if (name === 'Blockquote') quotes++
      const url = name === 'Link' && node.getChild('URL')
      if (!TEXT.has(name) || (url && !WEB.test(quote.slice(url.from, url.to)))) text = false
    }
  })
  if (!text || quotes !== 1 || lines.some((line) => readField(line))) return false
  // Every line of the quote has two characters more.
  let more = 2
  let end = quote.indexOf('\n')
  const place = (at: number): number => {
    for (; end >= 0 && end < at; end = quote.indexOf('\n', end + 1)) more += 2
    return at - more
  }
  return formats(tree, 0, quote.length, place) ===
    formats(source, from, from + quote.length - 2 * lines.length, (at) => at - from)
}

const quoted = (lines: string[]): string => lines.map((line) => line ? `> ${line}` : '>').join('\n')

/** What starts a block, such as a heading, a list, a table or a rule. For a number
 *  the mark comes after it. */
const BLOCK = /^(?:#{1,6}(?=\s|$)|[-+*](?=\s|$)|>|\||<|=+\s*$|-+\s*$|([-*_])(?:\s*\1){2,}\s*$|:?-+:?\s*\||\[[^\]]*\]:)/
const NUMBER = /^(\d{1,9})(?=[.)](?:\s|$))/
const startsBlock = (line: string): boolean => BLOCK.test(line.trimStart()) || NUMBER.test(line.trimStart())

/** The line with every character as it is. Its start gets a backslash where it would
 *  make a block, and spaces in front become ones that Markdown shows. A web address
 *  gets one too: as a link it would show the backslashes in it. */
function literal(line: string): string {
  const rest = line.trimStart()
  const space = line.slice(0, line.length - rest.length).replace(/\t/g, '    ').replace(/./gs, '\u00a0')
  const text = rest
    .replace(/[\\`*_[\]<>|~&]/g, '\\$&').replace(/:(?=:|\/\/)|www(?=\.)/g, '$&\\')
  // The rest can have its own backslash there already.
  return space + (NUMBER.test(rest) ? text.replace(NUMBER, '$1\\') : BLOCK.test(rest) && text[0] !== '\\' ? `\\${text}` : text)
}

/**
 * The part of `text` from `from` to `to` as a quote that reads as it did there. A
 * paragraph that is only text stays as it is, with its bold, code and web links. Any
 * other one shows its characters. `text` has `\n` line ends.
 */
export function quoteBlock(text: string, from: number, to: number): string {
  const start = text.lastIndexOf('\n', from - 1) + 1
  // The spaces before a first line show how far in it was.
  const first = text.slice(start, from).trim() ? from : start
  const lines = text.slice(first, to).split('\n')
  let next = first
  const starts = lines.map((line) => {
    const at = next
    next += line.length + 1
    return at
  })

  const code = new Set<number>()
  /** Lines that must not run together in print, as the words of a paragraph do. */
  const apart = new Set<number>()
  let row = 0
  const tree = noteParser.parse(text)
  tree.iterate({
    from: first, to,
    enter: (node) => {
      const isCode = node.name === 'FencedCode' || node.name === 'CodeBlock'
      if (!isCode && node.name !== 'Table') return undefined
      // Blocks come in the order of the text.
      while (starts[row + 1] <= node.from) row++
      for (let i = row; starts[i] <= node.to; i++) {
        apart.add(i)
        if (isCode) code.add(i)
      }
      return false
    }
  })
  lines.forEach((line, i) => { if (startsBlock(line)) apart.add(i) })

  const out: string[] = []
  for (let i = 0; i < lines.length;) {
    if (!lines[i].trim()) {
      out.push('')
      i++
      continue
    }
    const begin = i
    while (i < lines.length && lines[i].trim()) i++
    const paragraph = lines.slice(begin, i)
    const plain = !paragraph.some((_, n) => code.has(begin + n)) && isText(paragraph, tree, starts[begin])
    paragraph.forEach((line, n) => {
      const shown = plain ? line : literal(line)
      const alone = n < paragraph.length - 1 && (apart.has(begin + n) || apart.has(begin + n + 1))
      out.push(alone ? `${shown.trimEnd()}  ` : shown)
    })
  }
  return quoted(out)
}

/** What YAML would read as something else than the text of a name. */
const NOT_PLAIN = /^[[\]{}&*!|>%@`"',#]|^[?:-](?:\s|$)|:(?:\s|$)|\s#|[\r\n]/

/**
 * The text that names the note at `path` in the header and in a link from `file`, or
 * undefined when none can. It says all folders where it can: a note made later can
 * have the same name, or the same folder and name.
 */
export function sourceName(
  path: string, file: string, root: string, resolve: ReturnType<typeof targetResolver>
): string | undefined {
  // The longest starts with the vault's own name, and stops working when that changes.
  const [withVault, ...inVault] = spellings(path, root).reverse()
  return [...inVault, withVault]
    .find((text) => linkable(text) && !NOT_PLAIN.test(text) && resolve(text, file).id === path)
}

/** The header and the body of a note about the characters `from` to `to`, counted as
 *  the editor counts them, of the file `content`. */
export function thoughtNote(content: string, from: number, to: number, source: string): { header: string; text: string } {
  const { text, place } = editorText(content)
  const [start, end] = [place(from), place(to)]
  // The index reads links in the header of a note somebody wrote. A quoted one is no link.
  const quote = JSON.stringify(content.slice(start, end))
    .replace(/\[(?=\[)/g, '\\u005b').replace(/[\u0085\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  return {
    header: ['---', `source: ${source}`, 'cite:', '  - chunk: 0', `    span: ${start}-${end}`, `    quote: ${quote}`, '---'].join('\n'),
    text: `${quoteBlock(text, from, to)}\n\nSource: [[${source}]]\n`
  }
}
