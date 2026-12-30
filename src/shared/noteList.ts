import type { SyntaxNode } from '@lezer/common'
import { noteParser } from './markdown/noteParser'
import { parseProperty, type PropertyCondition } from './properties'

/** What a `list` code block asks for. */
export interface NoteList {
  /** All must hold. */
  conditions: PropertyCondition[]
  /** Properties to show beside each note, as the reader wrote them. */
  columns: string[]
  sort: { property: string; down: boolean } | null
  /** Lines it could not read, by their text. The conditions it did read still hold. */
  unread: string[]
  /** Each `[[link]]` in a condition, by its place in the text, for a rename to follow. */
  links: { from: number; to: number }[]
}

const OPTION = /^(columns|sort)[ \t]*:(?!:)(.*)$/i
/** A note that says this has several values, so no one value equals it. */
const SEVERAL_LINKS = /^\[\[[^[\]]+\]\](?:\s*,\s*\[\[[^[\]]+\]\])+$/

/**
 * Read the text of a `list` block:
 *
 *     status:: active
 *     columns: author, year
 *     sort: year down
 *
 * This is the only reader. The editor, print, a rename and *Keep this list* all
 * use it, so they cannot disagree.
 */
export function readNoteList(text: string): NoteList {
  const list: NoteList = { conditions: [], columns: [], sort: null, unread: [], links: [] }
  const used = new Set<string>()

  const readOption = (name: string, value: string): boolean => {
    const names = value.split(',').map((property) => property.trim()).filter(Boolean)
    if (used.has(name) || !names.length || names.some((property) => /[:[\]]/.test(property))) return false
    if (name === 'columns') list.columns = names
    else {
      if (names.length > 1) return false
      const property = names[0].replace(/\s+down$/i, '')
      list.sort = { property, down: property !== names[0] }
    }
    used.add(name)
    return true
  }

  let start = 0
  for (const line of text.split('\n')) {
    const said = line.trim()
    const option = OPTION.exec(said)
    // A bullet or a quote mark is not part of a property's name.
    const condition = option || /^[-*+>#]\s/.test(said) ? null : parseProperty(said)
    if (condition && !(condition.value?.plain && SEVERAL_LINKS.test(condition.value.text))) {
      list.conditions.push(condition)
      const at = start + line.indexOf(said)
      // The same parser as for a note, so a link in `code` stays as it is in both.
      if (said.includes('[[')) noteParser.parse(said).iterate({
        enter: ({ name, from, to }) => { if (name === 'Wikilink') list.links.push({ from: at + from, to: at + to }) }
      })
    } else if (said && !(option && readOption(option[1].toLowerCase(), option[2]))) list.unread.push(said)
    start += line.length + 1
  }
  return list
}

/** Whether a code block that opens with this text after its marks is a list. */
export const isListInfo = (info: string): boolean => /^list(?:\s|$)/.test(info.trim())

/**
 * The text inside a `list` block, and where it starts, or null for any other
 * code block. A block without its closing marks runs to the end of the note, so
 * it stays code. Quote marks and indents become spaces, which keeps every place
 * in the text where it was.
 */
export function listBlockText(
  node: SyntaxNode, read: (from: number, to: number) => string
): { from: number; text: string } | null {
  const info = node.getChild('CodeInfo')
  const marks = node.getChildren('CodeMark')
  if (node.name !== 'FencedCode' || marks.length < 2 || !info || !isListInfo(read(info.from, info.to))) return null
  let from = info.to
  let end = info.to
  let text = ''
  for (const part of node.getChildren('CodeText')) {
    if (!text) from = end = part.from
    text += read(end, part.from).replace(/[^\n]/g, ' ') + read(part.from, part.to)
    end = part.to
  }
  return { from, text }
}
