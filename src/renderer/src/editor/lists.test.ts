import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { computeSpans, type DecoSpan } from './livePreview'

function spans(doc: string, cursor?: number): DecoSpan[] {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(cursor ?? 0),
    extensions: [markdown({ extensions: [GFM] })]
  })
  ensureSyntaxTree(state, doc.length, 5000)
  return computeSpans(state, [{ from: 0, to: doc.length }], cursor !== undefined)
}
/** The marks of a note as `what it replaces -> what it shows`. */
const marks = (doc: string, cursor?: number): string[] => spans(doc, cursor)
  .filter((s) => s.kind === 'marker' || s.kind === 'markersource')
  .map((s) => {
    const box = s.checked === undefined ? '' : s.checked ? '[done]' : '[open]'
    return `${JSON.stringify(doc.slice(s.from, s.to))} ${s.kind === 'marker' ? '->' : 'stays'} ${s.label}${box}`
  })
const indents = (doc: string): number[] => spans(doc).filter((s) => s.kind === 'listline').map((s) => s.width!)

describe('list marks', () => {
  it('shows a bullet for each level', () => {
    expect(marks('- a\n  - b\n    - c\n')).toEqual(['"- " -> •', '"  - " -> ◦', '"    - " -> ▪'])
    const [one, two, three] = indents('- a\n  - b\n    - c\n')
    expect(two).toBeGreaterThan(one)
    expect(three - two).toBeCloseTo(two - one)
  })

  it('counts numbers from the first one, as print does', () => {
    expect(marks('3. a\n3. b\n9. c\n')).toEqual(['"3. " -> 3.', '"3. " -> 4.', '"9. " -> 5.'])
    expect(marks('1) a\n')).toEqual(['"1) " -> 1)'])
  })

  it('gives every item of a list the same column, wide enough for its longest number', () => {
    const long = Array.from({ length: 1000 }, () => '1. a').join('\n')
    const widths = new Set(indents(long))
    expect(widths.size).toBe(1)
    expect([...widths][0]).toBeGreaterThan(indents('1. a')[0])
  })

  it('lines up the later lines of an item under its text', () => {
    const doc = '- a\n  more\nlazy\n\n  second paragraph\n'
    expect(new Set(indents(doc)).size).toBe(1)
    expect(indents(doc)).toHaveLength(4)
    expect(marks(doc)).toEqual(['"- " -> •', '"  " -> ', '"" -> ', '"  " -> '])
  })

  it('keeps the indentation of code in an item', () => {
    expect(marks('- a\n\n  ```\n  x\n    y\n  ```\n').slice(2, 4)).toEqual(['"  " -> ', '"  " -> '])
  })

  it('reads items that start on the same line, and lists in quotes', () => {
    expect(marks('- 1. a\n')).toEqual(['"- " -> •', '"1. " -> 1.'])
    expect(marks('> - a\n>   b\n')).toEqual(['" - " -> •', '"   " -> '])
  })

  it('leaves properties, rules and code that look like lists alone', () => {
    expect(marks('---\ntags:\n  - one\n---\n\ntext\n')).toEqual([])
    expect(marks('- - -\n')).toEqual([])
    expect(marks('```\n- a\n```\n')).toEqual([])
  })
})

describe('task boxes', () => {
  it('shows the state and hides the bullet, but keeps a number', () => {
    expect(marks('- [ ] a\n- [x] b\n- [X] c\n')).toEqual(['"- [ ] " -> [open]', '"- [x] " -> [done]', '"- [X] " -> [done]'])
    expect(marks('1. [x] a\n')).toEqual(['"1. [x] " -> 1.[done]'])
    expect(spans('- [ ] buy milk\n').find((s) => s.kind === 'marker')?.target).toBe('buy milk')
  })

  it('needs the box to be a task in Markdown', () => {
    expect(marks('- [y] a\n- [x]b\n')).toEqual(['"- " -> •', '"- " -> •'])
    expect(marks('[ ] a\n')).toEqual([])
  })
})

describe('list marks in Live', () => {
  const doc = '- [ ] one\n- two\n'
  it('shows the source while the cursor touches the marks', () => {
    expect(marks(doc, 3)).toEqual(['"- [ ] " stays [open]', '"- " -> •'])
    expect(marks(doc, 6)[0]).toContain('stays')
  })
  it('keeps the box while the cursor is in the text', () => {
    expect(marks(doc, 8)[0]).toContain('->')
  })
  it('does not move the text when the source shows', () => {
    const widths = (at?: number) => spans(doc, at).filter((s) => s.width !== undefined).map((s) => s.width)
    expect(widths(3)).toEqual(widths())
  })
})
