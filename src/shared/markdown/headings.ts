import type { SyntaxNode, Tree } from '@lezer/common'
import { startsHeader } from './noteHeader'
import { noteParser } from './noteParser'

/**
 * A note's headings, and the one rule for which of them a link opens. The editor
 * and the main process both use it, so a rename keeps exactly the links that
 * worked. Text here has `\n` line endings, as in the editor.
 */

export interface Heading {
  level: number
  /** The words of the heading, without Markdown marks. */
  text: string
  /** The words as written, with marks such as `**` but not the `##`. */
  source: string
}

export interface PlacedHeading extends Heading {
  from: number
  /** Where `source` starts. */
  sourceFrom: number
}

/** A heading of a saved note: its place in the list, and its words as a check. */
export type HeadingRef = Pick<Heading, 'source'> & { index: number }

/** A place in the outline, or the words after `#` in a link. */
export type HeadingTarget = number | string

type ReadText = (from: number, to: number) => string

const HEADING = /^(?:ATX|Setext)Heading(\d)$/
const MARK = /^(?:HeaderMark|EmphasisMark|CodeMark|LinkMark|StrikethroughMark|LinkTitle|LinkLabel|HTMLTag|Comment)$/

function headingText(read: ReadText, heading: SyntaxNode): string {
  let text = ''
  let at = heading.from
  const replace = (from: number, to: number, shown = ''): false => {
    text += read(at, from) + shown
    at = to
    return false
  }
  heading.cursor().iterate((node) => {
    if (node.name === 'Wikilink') {
      const [target, alias] = read(node.from + 2, node.to - 2).split('|')
      return replace(node.from, node.to, alias ?? target)
    }
    if (node.name === 'Escape') return replace(node.from, node.from + 1)
    // Plain words in square brackets also parse as a link, one that goes nowhere.
    if (node.name === 'Link' && !node.node.getChild('URL') && !node.node.getChild('LinkLabel')) return false
    // A bare address is a URL too, but there it is the text.
    const linked = node.name === 'URL' && /^(?:Link|Image)$/.test(node.node.parent?.name ?? '')
    if (linked || MARK.test(node.name)) return replace(node.from, node.to)
    return undefined
  })
  return (text + read(at, heading.to)).replace(/\s+/g, ' ').trim()
}

/** The words between the marks: `##` before and perhaps after, or a line below. */
function headingSource(read: ReadText, heading: SyntaxNode): Pick<PlacedHeading, 'source' | 'sourceFrom'> {
  const marks = heading.getChildren('HeaderMark')
  const from = marks[0].from === heading.from ? marks.shift()!.to : heading.from
  const words = read(from, marks[0]?.from ?? heading.to)
  return { source: words.trim(), sourceFrom: from + words.length - words.trimStart().length }
}

/** Where the block of properties at the top ends. Its closing `---` would
 *  otherwise turn the last property into a heading. This runs on every key, so a
 *  note that only starts with a rule is not read to its end. */
export function propertiesEnd(lines: Iterable<string>): number {
  const fence = /^---[ \t]*$/
  let end = -1
  let real: boolean | undefined
  for (const line of lines) {
    const first = end < 0
    end += line.length + 1
    if (fence.test(line)) {
      if (!first) return real ? end : 0
    } else if (first) return 0
    else {
      real ??= startsHeader(line)
      if (real === false) return 0
    }
  }
  return 0
}

/** The headings that divide the note. One inside a quote or a list does not. */
export function listHeadings(read: ReadText, tree: Tree, start: number): PlacedHeading[] {
  const headings: PlacedHeading[] = []
  tree.iterate({
    enter: (node) => {
      if (node.type.isTop) return undefined
      const level = HEADING.exec(node.name)?.[1]
      const text = level && node.from >= start ? headingText(read, node.node) : ''
      if (text) headings.push({ level: Number(level), text, from: node.from, ...headingSource(read, node.node) })
      return false
    }
  })
  return headings
}

/** The same list for a note that no editor shows. */
export const textHeadings = (text: string): PlacedHeading[] =>
  listHeadings((from, to) => text.slice(from, to), noteParser.parse(text), propertiesEnd(text.split('\n')))

/** The words of a heading without marks a link does not need. Inside a word `_`
 *  is a letter like any other. */
export const unmarked = (text: string): string =>
  text.normalize('NFC').replace(/[*`~\\[\]]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '').replace(/\s+/g, ' ').trim()

/** What two spellings of one heading share: no case, no Markdown marks. */
const plain = (text: string): string => unmarked(text.normalize('NFC').toLowerCase())

/** Finds the place of the heading that a link's words open, or -1. It reads the
 *  headings once, for a note that many links lead to. */
export function headingFinder(headings: Pick<Heading, 'text'>[]): (words: string) => number {
  const places = (form: (text: string) => string): ((words: string) => number | undefined) => {
    const first = new Map<string, number>()
    headings.forEach(({ text }, i) => { if (!first.has(form(text))) first.set(form(text), i) })
    return (words) => first.get(form(words))
  }
  // The same spelling wins over one that differs only in its marks.
  const exact = places((text) => text.normalize('NFC').toLowerCase().trim())
  const loose = places(plain)
  return (words) => exact(words) ?? loose(words) ?? -1
}

export const findHeading = <T extends Pick<Heading, 'text'>>(headings: T[], target: HeadingTarget): T | undefined =>
  headings[typeof target === 'number' ? target : headingFinder(headings)(target)]

/** Why a heading has to keep its words, if it does. The `title` of a map can be any word. */
export function fixedHeading(
  source: string, { document, map, title }: { document: boolean; map: boolean; title: boolean }
): string | undefined {
  if (document) return 'Quotes are checked against the text of a converted document, so its headings stay as they are.'
  if (map && !title && /^edges$/i.test(source)) return 'In a map, “Edges” is the heading for relationships.'
  return undefined
}
