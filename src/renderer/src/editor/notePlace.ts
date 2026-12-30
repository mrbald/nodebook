import { EditorView } from '@codemirror/view'

/** Where a reader was in a note: the cursor or selection, and the scroll position. */
export interface NotePlace {
  anchor: number
  head: number
  scroll?: ReturnType<EditorView['scrollSnapshot']>
  /** The selected text, to tell whether the same words are still there. */
  selected?: string
  /** For an outline map, which has no cursor: its scroll position and focused row. */
  map?: { top: number; row: number }
}

export const NOTE_START: NotePlace = { anchor: 0, head: 0 }

function noteView(): EditorView | null {
  const dom = document.querySelector<HTMLElement>('.note-content .cm-editor')
  return dom && EditorView.findFromDOM(dom)
}

const mapView = (): HTMLElement | null => document.querySelector<HTMLElement>('.note-content .map-view')
const mapRows = (map: HTMLElement): HTMLElement[] => [...map.querySelectorAll<HTMLElement>('.map-node-main')]

export function readNotePlace(): NotePlace | undefined {
  const view = noteView()
  if (!view) {
    const map = mapView()
    if (!map) return undefined
    const row = mapRows(map).findIndex((button) => button === document.activeElement)
    return { ...NOTE_START, map: { top: map.scrollTop, row } }
  }
  const { anchor, head, from, to } = view.state.selection.main
  return { anchor, head, scroll: view.scrollSnapshot(), selected: view.state.sliceDoc(from, to) }
}

/** Return to `place`, and put the keyboard in the note if asked. */
export function showNotePlace(place: NotePlace, focus: boolean): void {
  const view = noteView()
  if (!view) {
    const map = mapView()
    if (!map) return
    const rows = mapRows(map)
    map.scrollTop = place.map?.top ?? 0
    if (focus) (rows[place.map?.row ?? 0] ?? rows[0])?.focus({ preventScroll: true })
    return
  }
  const end = view.state.doc.length
  // If the note changed since, a selection could cover other words, and typing
  // would replace them. Then keep only the cursor.
  const same = view.state.sliceDoc(Math.min(place.anchor, place.head), Math.max(place.anchor, place.head)) === (place.selected ?? '')
  const anchor = same ? place.anchor : place.head
  view.dispatch({
    selection: { anchor: Math.min(anchor, end), head: Math.min(place.head, end) },
    effects: place.scroll ?? []
  })
  if (!focus) return
  // Reading view has no cursor, so let the keyboard scroll it instead.
  if (view.state.facet(EditorView.editable)) view.focus()
  else view.scrollDOM.focus({ preventScroll: true })
}
