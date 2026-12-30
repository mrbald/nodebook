import type { Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

/** Where a reader was in a note: the cursor or selection, and the scroll position. */
export interface NotePlace {
  anchor: number
  head: number
  scroll?: ReturnType<EditorView['scrollSnapshot']>
  /** The text then, if some of it was selected, to tell whether it has changed. */
  doc?: Text
  /** For an outline map, which has no cursor: its scroll position and focused row. */
  map?: { top: number; row: number; label: string }
}

export const NOTE_START: NotePlace = { anchor: 0, head: 0 }
export const NOTE_END: NotePlace = { anchor: Infinity, head: Infinity }

function noteView(): EditorView | null {
  const dom = document.querySelector<HTMLElement>('.note-content .cm-editor')
  return dom && EditorView.findFromDOM(dom)
}

const mapView = (): HTMLElement | null => document.querySelector<HTMLElement>('.note-content .map-view')
const mapRows = (map: HTMLElement): HTMLElement[] => [...map.querySelectorAll<HTMLElement>('.map-node-main')]
/** The words of a row, without the triangle that shows whether it is open. */
const rowLabel = (row?: HTMLElement): string => (row?.querySelector('.map-node-label') ?? row)?.textContent ?? ''

export function readNotePlace(): NotePlace | undefined {
  const view = noteView()
  if (!view) {
    const map = mapView()
    if (!map) return undefined
    const row = mapRows(map).findIndex((button) => button === document.activeElement)
    return { ...NOTE_START, map: { top: map.scrollTop, row, label: rowLabel(mapRows(map)[row]) } }
  }
  const { anchor, head, empty } = view.state.selection.main
  return { anchor, head, scroll: view.scrollSnapshot(), ...(empty ? {} : { doc: view.state.doc }) }
}

/** Return to `place`, and put the keyboard in the note if asked. */
export function showNotePlace(place: NotePlace, focus: boolean): void {
  const view = noteView()
  if (!view) {
    const map = mapView()
    if (!map) return
    const rows = mapRows(map)
    map.scrollTop = place.map?.top ?? 0
    if (!focus) return
    // Closed branches are open again, so the row can be further down.
    const same = (row: HTMLElement): boolean => rowLabel(row) === place.map?.label
    const row = rows.slice(Math.max(place.map?.row ?? 0, 0)).find(same) ?? rows.find(same) ?? rows[0]
    row?.focus({ preventScroll: true })
    return
  }
  const end = view.state.doc.length
  // If the note changed since, a selection could cover other words, and typing
  // would replace them. Then keep only the cursor.
  const anchor = place.doc?.eq(view.state.doc) ? place.anchor : place.head
  const head = Math.min(place.head, end)
  view.dispatch({
    selection: { anchor: Math.min(anchor, end), head },
    effects: place.scroll ?? (head ? EditorView.scrollIntoView(head) : [])
  })
  if (!focus) return
  // Reading view has no cursor, so let the keyboard scroll it instead.
  if (view.state.facet(EditorView.editable)) view.focus()
  else view.scrollDOM.focus({ preventScroll: true })
}
