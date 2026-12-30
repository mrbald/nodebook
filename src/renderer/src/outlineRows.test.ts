import { describe, expect, it } from 'vitest'
import type { OutlineNote } from '@shared/types'
import { outlineEntries, outlineRows, tickedNotes, toggleTick, type OutlineTicks } from './outlineRows'

const note = (path: string, children: OutlineNote[] = [], extra: Partial<OutlineNote> = {}): OutlineNote =>
  ({ path, title: path, ticked: true, children, more: 0, ...extra })
const none: OutlineTicks = new Map()

/** The ticked paths after toggling some notes in turn. */
function after(notes: OutlineNote[], ...paths: string[]): string[] {
  let ticks = none
  for (const path of paths) {
    const entries = outlineEntries(notes, ticks)
    ticks = toggleTick(entries, entries.find((entry) => entry.note.path === path)!)
  }
  return tickedNotes(outlineEntries(notes, ticks)).map(({ path }) => path)
}

describe('outline ticks', () => {
  const tree = [note('a', [note('b', [note('c'), note('d')]), note('e')])]

  it('lists every note with its level and what it sits under', () => {
    expect(outlineEntries(tree, none).map(({ note, parent, level }) => [note.path, parent?.note.path ?? null, level]))
      .toEqual([['a', null, 1], ['b', 'a', 2], ['c', 'b', 3], ['d', 'b', 3], ['e', 'a', 2]])
  })

  it('clears what is under a cleared note', () => {
    expect(after(tree, 'b')).toEqual(['a', 'e'])
    expect(after(tree, 'a')).toEqual([])
  })

  it('ticks the notes above a ticked note, and only those', () => {
    expect(after(tree, 'a', 'c')).toEqual(['a', 'b', 'c'])
  })

  it('ticks one note again without the notes cleared with it', () => {
    expect(after(tree, 'b', 'b')).toEqual(['a', 'b', 'e'])
  })

  it('leaves similar notes alone until the reader ticks one', () => {
    const similar = [note('a', [note('s', [note('t', [], { ticked: false })], { similar: true, ticked: false })])]
    expect(after(similar)).toEqual(['a'])
    expect(after(similar, 't')).toEqual(['a', 's', 't'])
  })

  it('gives notes a place under one the outline has, which is never saved again', () => {
    const known = [note('k', [note('x', [note('y')])], { known: true, ticked: false })]
    expect(tickedNotes(outlineEntries(known, none))).toEqual([{ path: 'x', parent: 'k' }, { path: 'y', parent: 'x' }])
    expect(after(known, 'x', 'y')).toEqual(['x', 'y'])
  })

  it('clears notes under one the outline has too, and ticks one of them by itself', () => {
    const tree = [note('a', [note('k', [note('y', [note('z')])], { known: true, ticked: false }), note('b')])]
    expect(after(tree, 'a')).toEqual([])
    expect(after(tree, 'a', 'y')).toEqual(['y'])
    expect(after(tree, 'a', 'z')).toEqual(['y', 'z'])
  })

  it('starts a note cleared when it is listed later under a cleared one', () => {
    const outline = (...below: OutlineNote[]): OutlineNote[] => [note('a', [note('known', below, { known: true })])]
    const entries = outlineEntries(outline(note('x')), none)
    const ticks = toggleTick(entries, entries[0])
    expect(tickedNotes(outlineEntries(outline(note('x'), note('later')), ticks))).toEqual([])
    expect(tickedNotes(outlineEntries(outline(note('x'), note('later')), none)).map(({ path }) => path)).toEqual(['a', 'x', 'later'])
  })

  it('keeps the ticks that still apply when the tree changes', () => {
    const entries = outlineEntries(tree, none)
    const ticks = toggleTick(entries, entries.find(({ note }) => note.path === 'e')!)
    const longer = [note('a', [note('b'), note('e'), note('f')])]
    expect(tickedNotes(outlineEntries(longer, ticks)).map(({ path }) => path)).toEqual(['a', 'b', 'f'])
  })
})

describe('outline rows', () => {
  const rows = (notes: OutlineNote[], opened: [string, boolean][] = [], more = 0): string[] =>
    outlineRows(notes, more, outlineEntries(notes, none), new Map(opened)).map((row) =>
      `${'  '.repeat(row.level - 1)}${row.kind === 'more' ? `${row.count} more` : row.key + (row.hidden ? ` (${row.hidden})` : '')}`)

  it('opens a single start and says what its closed branches hold', () => {
    expect(rows([note('a', [note('b', [note('c'), note('d')]), note('e')])])).toEqual(['a', '  b (2)', '  e'])
  })

  it('keeps several starts closed, and opens notes the outline has', () => {
    expect(rows([note('a', [note('b')]), note('k', [note('x')], { known: true, ticked: false })], [], 3))
      .toEqual(['a (1)', 'k', '  x', '3 more'])
  })

  it('follows what the reader opened and closed', () => {
    const tree = [note('a', [note('b', [], { more: 4 }), note('c')])]
    expect(rows(tree, [['b', true]])).toEqual(['a', '  b', '    4 more', '  c'])
    expect(rows(tree, [['a', false]])).toEqual(['a (2)'])
  })
})
