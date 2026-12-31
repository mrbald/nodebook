import { Prec, StateEffect, StateField, type EditorState, type Transaction } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'

/**
 * The passage that a search result or a citation led to. It is highlighted and not
 * selected, so a key press cannot replace it. An edit or Escape takes it away.
 */
export interface Passage { from: number; to: number }

export const showPassage = StateEffect.define<Passage | null>()

const field = StateField.define<Passage | null>({
  create: () => null,
  update(value, tr) {
    const shown = tr.effects.find((effect) => effect.is(showPassage))
    return shown ? shown.value as Passage | null : tr.docChanged ? null : value
  },
  // Lowest, so that it goes around links and the other marks. Inclusive, so that
  // it also covers a link at its very end.
  provide: (f) => Prec.lowest(EditorView.decorations.from(f, (passage) => passage
    ? Decoration.set(Decoration.mark({ tagName: 'mark', class: 'cm-passage', inclusive: true }).range(passage.from, passage.to))
    : Decoration.none))
})

/** The part of the passage inside a block that is drawn in place of its text, or
 *  null. The block has to show it, because a mark on hidden text shows nothing. */
export function passageIn(state: EditorState, block: Passage): Passage | null {
  const passage = state.field(field, false)
  if (!passage || passage.from >= block.to || passage.to <= block.from) return null
  return { from: Math.max(passage.from, block.from), to: Math.min(passage.to, block.to) }
}

/** Goes around a drawn link or picture whose text holds the passage. */
export const DRAWN_PASSAGE = Decoration.mark({
  class: 'is-passage', attributes: { 'aria-current': 'true' }, inclusive: true
})

export const passageChanged = (tr: Transaction): boolean =>
  tr.state.field(field, false) !== tr.startState.field(field, false)

/** Marks a drawn block, or a part of it, as the place of the passage. */
export function markPassage(dom: Element, on: boolean): void {
  dom.classList.toggle('is-passage', on)
  if (on) dom.setAttribute('aria-current', 'true')
  else dom.removeAttribute('aria-current')
}

export const passageHighlight = [
  field,
  // On the whole editor, because the keyboard is not in the text in Reading view. The
  // text comes first, so Escape closes what is open above it before this.
  ViewPlugin.define((view) => {
    view.dom.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !view.state.field(field)) return
      event.preventDefault()
      view.dispatch({ effects: showPassage.of(null) })
    })
    return {}
  })
]
