import { invertedEffects } from '@codemirror/commands'
import {
  MapMode, RangeSet, RangeValue, StateEffect, StateField, type EditorState, type Extension, type Range
} from '@codemirror/state'

/** The ending of one line, kept just before its line break. It goes with the break. */
class Ending extends RangeValue {
  override startSide = 1
  override endSide = 1
  override mapMode = MapMode.TrackAfter
  constructor(readonly text: string) {
    super()
  }
  override eq(other: Ending): boolean {
    return other.text === this.text
  }
}

const restore = StateEffect.define<Range<Ending>[]>({
  map: (endings, changes) => endings.flatMap(({ from, value }) => {
    const at = changes.mapPos(from, 1, MapMode.TrackAfter)
    return at === null ? [] : [value.range(at)]
  })
})

/**
 * CodeMirror reports every line ending as `\n`, so saving that would rewrite
 * lines the reader never touched. New lines get the ending most of the text has.
 * A file can also mix endings, and then each of the others is remembered.
 */
export function lineEndings(original: string): { extension: Extension; read: (state: EditorState) => string } {
  const found = [...original.matchAll(/\r\n?|\n/g)]
  const count = (ending: string): number => found.filter(([text]) => text === ending).length
  const usual = ['\n', '\r\n', '\r'].reduce((best, ending) => count(ending) > count(best) ? ending : best)
  const others: Range<Ending>[] = []
  let shorter = 0 // CodeMirror counts every ending as one character.
  for (const { 0: text, index } of found) {
    if (text !== usual) others.push(new Ending(text).range(index - shorter))
    shorter += text.length - 1
  }
  if (!others.length) return { extension: [], read: ({ doc }) => doc.sliceString(0, undefined, usual) }

  const field = StateField.define<RangeSet<Ending>>({
    create: () => RangeSet.of(others),
    update(endings, tr) {
      if (tr.docChanged) endings = endings.map(tr.changes)
      for (const effect of tr.effects) if (effect.is(restore)) endings = endings.update({ add: effect.value, sort: true })
      return endings
    }
  })
  const undoable = invertedEffects.of((tr) => {
    const lost: Range<Ending>[] = []
    tr.changes.iterChangedRanges((from, to) => {
      if (to > from) tr.startState.field(field).between(from, to - 1, (at, _to, ending) => { lost.push(ending.range(at)) })
    })
    return lost.length ? [restore.of(lost)] : []
  })
  return {
    extension: [field, undoable],
    read(state) {
      const lines = state.doc.toString().split('\n')
      const ending = state.field(field).iter()
      let text = ''
      let at = 0
      let before = ''
      for (let i = 0; i < lines.length - 1; i++) {
        at += lines[i].length
        let own = usual
        if (ending.value && ending.from === at) {
          own = ending.value.text
          ending.next()
        }
        // `\r` and `\n` in a row would read as one line break, and lose the empty line.
        if (own === '\n' && before === '\r' && !lines[i]) own = '\r'
        text += lines[i] + own
        before = own
        at++
      }
      return text + lines[lines.length - 1]
    }
  }
}
