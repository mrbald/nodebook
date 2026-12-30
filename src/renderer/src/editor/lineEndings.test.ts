import { history, redo, undo } from '@codemirror/commands'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { lineEndings } from './lineEndings'

/** A note that is edited, and what would be saved. */
function open(original: string) {
  const { extension, read } = lineEndings(original)
  let state = EditorState.create({ doc: original, extensions: [history(), extension] })
  const dispatch = (tr: { state: EditorState }): void => { state = tr.state }
  return {
    saved: () => read(state),
    shown: () => state.doc.toString(),
    edit: (spec: TransactionSpec) => dispatch(state.update(spec)),
    /** Replace a piece of the text as the editor sees it. */
    replace: (old: string, insert: string) => {
      const from = state.doc.toString().indexOf(old)
      dispatch(state.update({ changes: { from, to: from + old.length, insert } }))
    },
    undo: () => undo({ state, dispatch }),
    redo: () => redo({ state, dispatch })
  }
}

describe('line endings', () => {
  it('reads back any text unchanged', () => {
    for (const text of ['', 'a', 'a\nb\n', 'a\r\nb\r\n', 'a\rb\r', 'a\r\nb\nc\rd', '\n\r\n\n\r\r\n', 'a\r\n\r\n\nb']) {
      expect(open(text).saved()).toBe(text)
    }
  })

  it('gives a new line the ending most lines have', () => {
    const note = open('a\r\nb\nc\r\n')
    note.replace('c', 'c\nd')
    expect(note.saved()).toBe('a\r\nb\nc\r\nd\r\n')
    const old = open('a\rb\r')
    old.replace('b', 'b\nc')
    expect(old.saved()).toBe('a\rb\rc\r')
  })

  it('changes no other line, wherever the edit is', () => {
    const text = 'one\ntwo\r\nthree\nfour\r\nfive\n'
    for (const word of ['one', 'two', 'three', 'four', 'five']) {
      const note = open(text)
      note.replace(word, 'x\ny')
      expect(note.saved()).toBe(text.replace(word, 'x\ny'))
    }
  })

  it('keeps an ending with its line break, and drops both together', () => {
    const note = open('a\nb\r\nc\nd\n')
    note.replace('b', 'b!')
    note.replace('c', '?c')
    expect(note.saved()).toBe('a\nb!\r\n?c\nd\n')
    note.replace('!\n?', ' ')
    expect(note.saved()).toBe('a\nb c\nd\n')
  })

  it('never joins a `\\r` and a new `\\n` into one line break', () => {
    const note = open('a\rb\nc\n')
    note.replace('b', '\nb')
    expect(note.saved()).toBe('a\r\rb\nc\n')
  })

  it('brings an ending back with undo, also after several edits in one step', () => {
    const text = 'a\nb\r\nc\r\nd\ne\nf\n'
    const note = open(text)
    // Deleting backwards joins into one step of the history.
    for (const at of [5, 4, 3]) note.edit({ changes: { from: at, to: at + 1 }, userEvent: 'delete.backward' })
    expect(note.saved()).toBe('a\nbd\ne\nf\n')
    note.undo()
    expect(note.saved()).toBe(text)
    note.redo()
    expect(note.saved()).toBe('a\nbd\ne\nf\n')
    note.undo()
    expect(note.saved()).toBe(text)
  })

  it('survives any edits, and undoing them all', () => {
    let seed = 7
    const next = (below: number): number => (seed = seed * 16807 % 2147483647) % below
    for (let round = 0; round < 200; round++) {
      const text = Array.from({ length: 12 }, () => ['a', 'bc', ''][next(3)] + ['\n', '\r\n', '\r'][next(3)]).join('')
      const note = open(text)
      const steps = 1 + next(6)
      for (let i = 0; i < steps; i++) {
        const length = note.saved().replace(/\r\n?/g, '\n').length
        const from = next(length + 1)
        const to = Math.min(length, from + next(4))
        note.edit({ changes: { from, to, insert: ['', 'x', '\n', 'y\nz'][next(4)] } })
        expect(note.saved().replace(/\r\n?/g, '\n')).toBe(note.shown())
      }
      while (note.undo()) { /* to the start */ }
      expect(note.saved()).toBe(text)
    }
  })
})
