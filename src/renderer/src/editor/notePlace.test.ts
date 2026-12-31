import { markdown } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { GFM } from '@lezer/markdown'
import { describe, expect, it } from 'vitest'
import { lineEndings } from './lineEndings'
import { markNote } from '@shared/revisit'
import { blockAtCursor, shownAtCursor, textChanges } from './notePlace'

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

describe('textChanges', () => {
  /** The note after it is marked, with the cursor, and how many places changed. */
  const mark = (note: string) => {
    const content = note.replace('‸', '')
    const { extension, read } = lineEndings(content)
    const state = EditorState.create({
      doc: content, selection: { anchor: note.replace(/\r\n?/g, '\n').indexOf('‸') }, extensions: extension
    })
    const transaction = state.update(textChanges(state, content, markNote(content, '2026-12-30')!.changes))
    const { head } = transaction.state.selection.main
    let places = 0
    transaction.changes.iterChanges(() => { places++ })
    return { read: read(transaction.state), below: transaction.state.sliceDoc(head), places }
  }
  const HEADER = '---\nrevisited: 2026-12-30\nrevisit: 2027-01-29\n---\n'

  it('adds a header, and the cursor stays at the same words', () => {
    expect(mark('‸# Ada\nText')).toEqual({ read: `${HEADER}# Ada\nText`, below: '# Ada\nText', places: 1 })
    expect(mark('# Ada\nTe‸xt')).toEqual({ read: `${HEADER}# Ada\nText`, below: 'xt', places: 1 })
    expect(mark('‸').read).toBe(HEADER)
  })

  it('leaves a rule at the top as it is', () => {
    expect(mark('---\r\n\nBody‸\n').read).toBe(`${HEADER}---\r\n\nBody\n`)
    expect(mark('---‸').read).toBe(`${HEADER}---`)
  })

  it('leaves the lines between two changes alone, with their own line ends', () => {
    const before = '---\r\nrevisit: never\r\ntags: a\nborn: 1815\r\n---\r\n# Ada\n\r\nTe‸xt\r\n'
    const after = before.replace('never', '2027-01-29').replace('1815\r\n', '1815\r\nrevisited: 2026-12-30\r\n').replace('‸', '')
    expect(mark(before)).toEqual({ read: after, below: 'xt\n', places: 2 })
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
