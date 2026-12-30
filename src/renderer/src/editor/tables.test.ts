import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { EditorView } from '@codemirror/view'
import { GFM } from '@lezer/markdown'
import { cellStart, tablePreview } from './tables'

function open(doc: string, live = true, cursor = 0): EditorState {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(cursor),
    extensions: [markdown({ extensions: [GFM] }), tablePreview({ live })]
  })
  ensureSyntaxTree(state, doc.length, 5000)
  // The field reads the finished tree on the next change of the state.
  return state.update({ changes: { from: doc.length, insert: '\n' } }).state
}
/** The text each table covers. */
function covered(state: EditorState): string[] {
  const out: string[] = []
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set !== 'function') set.between(0, state.doc.length, (from, to) => { out.push(state.sliceDoc(from, to)) })
  }
  return out
}

const TABLE = '| a | b |\n| - | - |\n| 1 | 2 |'

describe('tables', () => {
  it('covers the whole lines of each table', () => {
    expect(covered(open(`text\n\n${TABLE}\n\nmore\n\n${TABLE}\n`))).toEqual([TABLE, TABLE])
  })

  it('finds tables in quotes and lists', () => {
    const quoted = TABLE.replace(/^/gm, '> ')
    const listed = TABLE.replace(/^/gm, '  ')
    expect(covered(open(`x\n\n${quoted}\n\n- a\n\n${listed}\n`))).toEqual([quoted, listed])
  })

  it('leaves properties, code and a table beside a bullet as text', () => {
    expect(covered(open(`---\n${TABLE}\n---\n\nx\n`))).toEqual([])
    expect(covered(open(`x\n\n\`\`\`\n${TABLE}\n\`\`\`\n`))).toEqual([])
    expect(covered(open('x\n\n- | a |\n  | - |\n  | 1 |\n'))).toEqual([])
  })

  it('shows the text while the selection touches it, in Live only', () => {
    const doc = `x\n\n${TABLE}\n\ny\n`
    const live = open(doc)
    const inside = live.update({ selection: { anchor: 5 } }).state
    expect(covered(inside)).toEqual([])
    expect(covered(inside.update({ selection: { anchor: 0 } }).state)).toEqual([TABLE])
    expect(covered(open(doc, false, 5))).toEqual([TABLE])
  })

  it('keeps the tables a long note has not parsed yet', () => {
    const doc = `start\n\n${`${TABLE}\n\n${'Some *prose* to read.\n\n'.repeat(400)}`.repeat(60)}`
    const state = open(doc)
    expect(covered(state)).toHaveLength(60)
    // Replacing a word everywhere leaves nothing of the old tree to use again, so
    // the parser starts over and runs out of time.
    const changes = [...doc.matchAll(/prose/g)].map((m) => ({ from: m.index, to: m.index + 5, insert: 'words' }))
    const edited = state.update({ changes }).state
    expect(syntaxTree(edited).length).toBeLessThan(doc.length)
    expect(covered(edited)).toEqual(covered(state))
  })
})

describe('cellStart', () => {
  it('finds the text of a cell', () => {
    expect(cellStart('| a | b |', 0)).toBe(2)
    expect(cellStart('| a | b |', 1)).toBe(6)
    expect(cellStart('a | b', 1)).toBe(4)
    expect(cellStart('> | a | b |', 1)).toBe(8)
  })
  it('does not count a pipe after a backslash', () => {
    expect(cellStart('| a \\| b | c |', 1)).toBe(11)
  })
  it('goes to the end of a line that has fewer cells', () => {
    expect(cellStart('| a |', 3)).toBe(5)
  })
})
