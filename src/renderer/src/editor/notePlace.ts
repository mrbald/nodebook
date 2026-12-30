import { EditorView } from '@codemirror/view'

/** Where a reader was in a note: the cursor or selection, and the scroll position. */
export interface NotePlace {
  anchor: number
  head: number
  scroll?: ReturnType<EditorView['scrollSnapshot']>
  /** The note's length then, to tell whether it has changed since. */
  length?: number
  /** How far an outline map was scrolled. It has no cursor. */
  mapTop?: number
}

export const NOTE_START: NotePlace = { anchor: 0, head: 0 }

function noteView(): EditorView | null {
  const dom = document.querySelector<HTMLElement>('.note-content .cm-editor')
  return dom && EditorView.findFromDOM(dom)
}

const mapView = (): HTMLElement | null => document.querySelector<HTMLElement>('.note-content .map-view')

export function readNotePlace(): NotePlace | undefined {
  const view = noteView()
  if (!view) {
    const map = mapView()
    return map ? { ...NOTE_START, mapTop: map.scrollTop } : undefined
  }
  const { anchor, head } = view.state.selection.main
  return { anchor, head, scroll: view.scrollSnapshot(), length: view.state.doc.length }
}

/** Return to `place` and put the keyboard in the note. */
export function showNotePlace(place: NotePlace): void {
  const view = noteView()
  if (!view) {
    const map = mapView()
    if (!map) return
    map.scrollTop = place.mapTop ?? 0
    map.querySelector<HTMLElement>('.map-node-main')?.focus({ preventScroll: true })
    return
  }
  const end = view.state.doc.length
  // In a note that changed since, a selection could cover other words, and
  // typing would replace them. Keep only the cursor.
  const anchor = (place.length ?? end) === end ? place.anchor : place.head
  view.dispatch({
    selection: { anchor: Math.min(anchor, end), head: Math.min(place.head, end) },
    effects: place.scroll ?? []
  })
  // Reading view has no cursor, so let the keyboard scroll it instead.
  if (view.state.facet(EditorView.editable)) view.focus()
  else view.scrollDOM.focus({ preventScroll: true })
}
