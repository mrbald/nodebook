import type { SyntaxNode } from '@lezer/common'
import { propertiesEnd } from './headings'
import { editorText, noteParser } from './noteParser'

/** What stands before a code block's opening marks on their line. One that starts
 *  beside a bullet shares its line, so it stays text on screen and in print. */
export const standsAlone = (before: string): boolean => /^[ \t>]*$/.test(before)

/** The code blocks of a saved note that the editor can show as a list or a map.
 *  `read` takes places in the editor's text, and `place` finds them in the file. */
export function shownBlocks(content: string): {
  nodes: SyntaxNode[]
  read: (from: number, to: number) => string
  place: (at: number) => number
} {
  const { text, place } = editorText(content)
  const start = propertiesEnd(text.split('\n'))
  const nodes: SyntaxNode[] = []
  noteParser.parse(text).iterate({
    enter: ({ name, node, from }) => {
      if (name !== 'FencedCode') return
      if (from >= start && standsAlone(text.slice(text.lastIndexOf('\n', from - 1) + 1, from))) nodes.push(node)
    }
  })
  return { nodes, read: (from, to) => text.slice(from, to), place }
}
