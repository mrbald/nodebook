import { EditorView } from '@codemirror/view'

/** Where a reader was in a note: the cursor or selection, and the scroll position. */
export interface NotePlace {
  anchor: number
  head: number
  scroll?: ReturnType<EditorView['scrollSnapshot']>
}

export const NOTE_START: NotePlace = { anchor: 0, head: 0 }

function noteView(): EditorView | null {
  const dom = document.querySelector<HTMLElement>('.note-content .cm-editor')
  return dom && EditorView.findFromDOM(dom)
}

export function readNotePlace(): NotePlace | undefined {
  const view = noteView()
  if (!view) return undefined
  const { anchor, head } = view.state.selection.main
  return { anchor, head, scroll: view.scrollSnapshot() }
}

/** Return to `place` and put the keyboard in the note. */
export function showNotePlace(place: NotePlace): void {
  const view = noteView()
  if (!view) return
  // The note may be shorter than when the place was kept.
  const end = view.state.doc.length
  view.dispatch({
    selection: { anchor: Math.min(place.anchor, end), head: Math.min(place.head, end) },
    effects: place.scroll ?? []
  })
  // Reading view has no cursor, so let the keyboard scroll it instead.
  if (view.state.facet(EditorView.editable)) view.focus()
  else view.scrollDOM.focus({ preventScroll: true })
}
