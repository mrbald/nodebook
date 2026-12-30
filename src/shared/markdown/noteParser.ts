import { GFM, parser } from '@lezer/markdown'
import { WikilinkExtension } from './wikilink'

/** Reads Markdown exactly as the editor does, tables included. What looks like a
 *  link on screen is then a link for the index and for renames, and code is not. */
export const noteParser = parser.configure([GFM, WikilinkExtension])

/**
 * A file's text as the editor has it: every line ends with `\n`. The parser knows
 * no other line end, so it reads this one. `place` turns a place in it into the
 * same place in the file.
 */
export function editorText(content: string): { text: string; place: (at: number) => number } {
  const text = content.replace(/\r\n?/g, '\n')
  /** Where in `text` each line break is that has two characters in the file. */
  const longer: number[] = []
  if (text.length < content.length) {
    for (const { index } of content.matchAll(/\r\n/g)) longer.push(index - longer.length)
  }
  return {
    text,
    place(at) {
      let low = 0
      let high = longer.length
      while (low < high) {
        const middle = (low + high) >> 1
        if (longer[middle] < at) low = middle + 1
        else high = middle
      }
      return at + low
    }
  }
}
