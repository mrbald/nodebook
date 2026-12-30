import { markdown } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { GFM } from '@lezer/markdown'
import { describe, expect, it } from 'vitest'
import { blockAtCursor, shownAtCursor } from './notePlace'

/** The note after the block goes in. `‸` is the cursor, before and after. */
function insert(note: string): string {
  const at = note.indexOf('‸')
  const state = EditorState.create({
    doc: note.replace('‸', ''), selection: { anchor: at }, extensions: markdown({ extensions: [GFM] })
  })
  const { state: after } = state.update(blockAtCursor(state, 'BLOCK'))
  const { head } = after.selection.main
  return `${after.sliceDoc(0, head)}‸${after.sliceDoc(head)}`
}

describe('blockAtCursor', () => {
  it.each([
    ['an empty note', '‸', 'BLOCK\n‸'],
    ['an empty line', 'One\n\n‸\n\nTwo', 'One\n\nBLOCK\n‸\nTwo'],
    ['a line of spaces', 'One\n    ‸', 'One\n\nBLOCK\n‸'],
    ['the only empty line between two parts', 'One\n‸\nTwo', 'One\n\nBLOCK\n‸\nTwo'],
    ['a heading', '# O‸ne\nTwo', '# One\n\nBLOCK\n‸\nTwo'],
    ['the start of a paragraph', '‸One\ntwo\n\nThree', 'One\ntwo\n\nBLOCK\n‸\nThree'],
    ['a table', '| a |\n| - |\n| ‸b |\n| c |\n', '| a |\n| - |\n| b |\n| c |\n\nBLOCK\n‸'],
    ['a list', '- one‸\n\n- two\n\nEnd', '- one\n\n- two\n\nBLOCK\n‸\nEnd'],
    ['an empty line in a code block', '```\na\n‸\nb\n```\nEnd', '```\na\n\nb\n```\n\nBLOCK\n‸\nEnd'],
    ['a quote', '> one‸\n> two', '> one\n> two\n\nBLOCK\n‸'],
    ['the properties', '---\nup: ‸x\n---\nText', '---\nup: x\n---\n\nBLOCK\n‸\nText']
  ])('keeps %s whole', (_name, note, after) => {
    expect(insert(note)).toBe(after)
  })
})

describe('shownAtCursor', () => {
  const block = '```map\nlayout: tree\n```'
  const goesIn = (note: string): boolean => {
    const at = note.indexOf('‸')
    const state = EditorState.create({
      doc: note.replace('‸', ''), selection: { anchor: at }, extensions: markdown({ extensions: [GFM] })
    })
    return shownAtCursor(state, block) !== null
  }

  it.each(['‸', '# One‸\n\nTwo', '```js\na‸\n```', `Other\n\n${block}‸`])('puts a block into %j', (note) => {
    expect(goesIn(note)).toBe(true)
  })

  it.each(['```js\nlet a‸', '~~~\na\n\n```map\n‸', '<!-- a\n\nb‸'])('leaves %j alone, where it would be more of the text', (note) => {
    expect(goesIn(note)).toBe(false)
  })
})
