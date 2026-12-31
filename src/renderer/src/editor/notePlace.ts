import { isolateHistory } from '@codemirror/commands'
import { ensureSyntaxTree, forceParsing, syntaxTree } from '@codemirror/language'
import type { EditorState, Text, TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { shownBlocks } from '@shared/markdown/codeBlocks'
import { propertiesEnd } from './headings'

/** Where a reader was in a note: the cursor or selection, and the scroll position. */
export interface NotePlace {
  anchor: number
  head: number
  scroll?: ReturnType<EditorView['scrollSnapshot']>
  /** The text then, if some of it was selected, to tell whether it has changed. */
  doc?: Text
  /** For an outline map, which has no cursor: its scroll position and focused row. */
  map?: { top: number; at?: string; label: string }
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
    const row = mapRows(map).find((button) => button === document.activeElement)
    return { ...NOTE_START, map: { top: map.scrollTop, at: row?.dataset.at, label: rowLabel(row) } }
  }
  const { anchor, head, empty } = view.state.selection.main
  return { anchor, head, scroll: view.scrollSnapshot(), ...(empty ? {} : { doc: view.state.doc }) }
}

/**
 * Call this before scrolling to a place. Tables are drawn only once the note is
 * parsed. If that came later, the note would change its height and lose the place.
 */
export function drawTables(view: EditorView): void {
  forceParsing(view, view.state.doc.length, 200)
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
    // The outline can have changed. Then look for the same words elsewhere.
    const same = rows.filter((row) => rowLabel(row) === place.map?.label)
    const row = same.find(({ dataset }) => dataset.at === place.map?.at) ?? same[0] ?? rows[0]
    row?.focus({ preventScroll: true })
    return
  }
  const end = view.state.doc.length
  drawTables(view)
  // If the note changed since, a selection could cover other words, and typing
  // would replace them. Then keep only the cursor.
  const anchor = place.doc?.eq(view.state.doc) ? place.anchor : place.head
  const head = Math.min(place.head, end)
  view.dispatch({
    selection: { anchor: Math.min(anchor, end), head },
    effects: place.scroll ?? (head ? EditorView.scrollIntoView(head) : [])
  })
  if (focus) focusNote(view)
}

/** Puts the keyboard in a note. Reading view has no cursor, so there it scrolls. */
export function focusNote(view: EditorView): void {
  if (view.state.facet(EditorView.editable)) view.focus()
  else view.scrollDOM.focus({ preventScroll: true })
}

/**
 * Puts `block` at the cursor, on lines of its own, as one step for undo. In the
 * middle of a paragraph, a table, a list, a quote or the properties at the top it
 * goes after that part, so it does not break it. The cursor ends on the line below.
 */
export function blockAtCursor(state: EditorState, block: string): TransactionSpec {
  const { doc, selection: { main: { head } } } = state
  let line = doc.lineAt(head)
  const top = propertiesEnd(state)
  if (top && head <= top) line = doc.lineAt(top)
  else {
    const tree = ensureSyntaxTree(state, doc.length, 200) ?? syntaxTree(state)
    for (let part = tree.topNode.firstChild; part && part.from <= line.to; part = part.nextSibling) {
      if (part.to > line.to) line = doc.lineAt(part.to)
    }
  }
  const empty = (n: number): boolean => !doc.line(n).text.trim()
  const from = empty(line.number) ? line.from : line.to
  const above = from > line.from ? '\n\n' : line.number > 1 && !empty(line.number - 1) ? '\n' : ''
  const below = line.number < doc.lines && empty(line.number + 1) ? '' : '\n'
  return {
    changes: { from, to: line.to, insert: above + block + below },
    selection: { anchor: from + above.length + block.length + 1 },
    annotations: isolateHistory.of('full'),
    userEvent: 'input',
    scrollIntoView: true
  }
}

/** Puts a code block at the cursor as `blockAtCursor` does, or null where the note
 *  would not show it as a block, such as below a code block that has no end. */
export function shownAtCursor(state: EditorState, block: string): TransactionSpec | null {
  const spec = blockAtCursor(state, block)
  const before = shownBlocks(state.doc.toString()).nodes.length
  const { nodes, read } = shownBlocks(state.update(spec).state.doc.toString())
  return nodes.length === before + 1 && nodes.some(({ from, to }) => read(from, to) === block) ? spec : null
}

/** Puts a code block at the cursor of the note on screen. False if it cannot go there. */
export function insertInNote(block: string): boolean {
  const view = noteView()
  if (!view || view.state.readOnly) return false
  const spec = shownAtCursor(view.state, block)
  if (!spec) return false
  view.dispatch(spec)
  view.focus()
  return true
}
