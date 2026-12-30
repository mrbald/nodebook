import { describe, expect, it } from 'vitest'
import { EditorSelection, type EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { EditorView } from '@codemirror/view'
import { GFM } from '@lezer/markdown'
import { renderMarkdown } from '../markdownRender'
import { parsedState } from './parsedState'
import { cellStart, tablePreview } from './tables'

function open(doc: string, live = true, cursor = 0): EditorState {
  return parsedState({
    doc,
    selection: EditorSelection.cursor(cursor),
    extensions: [markdown({ extensions: [GFM] }), tablePreview({ live })]
  })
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
    expect(covered(open(`---\nnote: >\n\n${TABLE}\n---\n\nx\n`))).toEqual([])
    // Two rules are not a block of properties, so a table between them is one.
    expect(covered(open(`---\n\n${TABLE}\n\n---\n\nx\n`))).toEqual([TABLE])
    expect(covered(open(`x\n\n\`\`\`\n${TABLE}\n\`\`\`\n`))).toEqual([])
    expect(covered(open('x\n\n- | a |\n  | - |\n  | 1 |\n'))).toEqual([])
  })

  it('leaves a table as text where print ends it at another line', () => {
    // Print shows the last line as code, and the table would hide a part of it.
    expect(covered(open(`x\n\n${TABLE}\n    KEEP | LITERAL | GONE\n`))).toEqual([])
    expect(covered(open(`x\n\n- a\n\n  ${TABLE.replace(/\n/g, '\n  ')}\n      KEEP | LITERAL | GONE\n`))).toEqual([])
    // A line outside the quote does not belong to the table in it.
    expect(covered(open(`x\n\n${TABLE.replace(/^/gm, '> ')}\n| 3 | 4 |\n`))).toEqual([])
    // Up to three spaces change nothing.
    const uneven = `${TABLE}\n   | 3 | 4 |`
    expect(covered(open(`x\n\n${uneven}\n`))).toEqual([uneven])
  })

  it('leaves a table as text where print adds it to the text of a list or a quote', () => {
    expect(covered(open(`- item\n${TABLE}\n`))).toEqual([])
    expect(covered(open(`> - item\n${TABLE.replace(/^/gm, '> ')}\n`))).toEqual([])
    expect(covered(open(`- item\n\n${TABLE}\n`))).toEqual([TABLE])
    expect(covered(open(`text\n${TABLE}\n`))).toEqual([TABLE])
  })

  it('finds tables in deep lists, with tabs, and in lists in quotes', () => {
    for (const [before, prefix] of [
      ['1. a\n   - b\n\n', '     '], ['- a\n\n', '\t'], ['> - a\n>\n', '>   '], ['- > - a\n  >\n', '  >   '], ['-\n', '  ']
    ]) {
      const table = TABLE.replace(/^/gm, prefix)
      expect(covered(open(`x\n\n${before}${table}\n`)), before).toEqual([table])
    }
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
  it('counts the cells that print shows, also after two backslashes', () => {
    const row = '| a\\\\|b | c |'
    expect(renderMarkdown(`| x | y |\n| - | - |\n${row}`)).toContain('<td>c</td>')
    expect(cellStart(row, 1)).toBe(row.indexOf('c'))
  })
  it('goes to the end of a line for the next cell, and has no place for one further on', () => {
    expect(cellStart('| a |', 1)).toBe(5)
    expect(cellStart('| a |  ', 1)).toBe(7)
    expect(cellStart('| a |', 2)).toBeNull()
  })
  it('has no place for a missing cell when that would be in the text of another', () => {
    expect(cellStart('Alice', 1)).toBeNull()
    expect(cellStart('| a | b', 2)).toBeNull()
    expect(cellStart('| a \\|', 1)).toBeNull()
  })
})
