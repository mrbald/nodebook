import { openSearchPanel, searchPanelOpen } from '@codemirror/search'
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

const MAC = /Mac/.test(navigator.platform)

/** Reading view has no cursor, so keys never reach the editor's own shortcuts.
 *  This opens find for it, and lets the keyboard scroll again after find closes. */
export const findInReading = ViewPlugin.fromClass(class {
  constructor(readonly view: EditorView) {
    document.addEventListener('keydown', this.onKeyDown)
  }
  update({ startState, state }: ViewUpdate): void {
    if (searchPanelOpen(startState) && !searchPanelOpen(state)) {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) this.view.scrollDOM.focus({ preventScroll: true })
      })
    }
  }
  destroy(): void {
    document.removeEventListener('keydown', this.onKeyDown)
  }
  readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key.toLowerCase() !== 'f' || event.shiftKey || event.altKey) return
    if (event.defaultPrevented || !(MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return
    // Settings, a map or a dialog can cover the note.
    if (!this.view.dom.getClientRects().length || document.querySelector('[role="dialog"][aria-modal="true"]')) return
    event.preventDefault()
    openSearchPanel(this.view)
  }
})
