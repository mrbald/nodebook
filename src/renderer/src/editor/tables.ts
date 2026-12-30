import { syntaxTree } from '@codemirror/language'
import {
  EditorSelection, Prec, StateField, type ChangeDesc, type EditorState, type Extension, type Range, type Transaction
} from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, keymap, type Rect, WidgetType } from '@codemirror/view'
import { renderMarkdown } from '../markdownRender'
import { propertiesEnd } from './headings'
import { listDepth } from './lists'

/**
 * Tables in Live and Reading. The print renderer decides what a table contains,
 * so the screen, the printed page and the PDF agree.
 *
 * A table covers whole lines, and CodeMirror accepts such a change to its layout
 * only from the editor's state. That is why this is a state field and not part
 * of the live preview plugin.
 */

export interface TableActions {
  /** Live: the cursor can go into a table, which then shows its text. */
  live: boolean
  openLink?: (target: string) => void
  openUrl?: (url: string) => void
  linkExists?: (target: string) => boolean
  /** Absent where the note's pictures cannot be shown. `before` counts the
   *  placements of the same picture earlier in this table. */
  figures?: { path: string; open: (id: string, label: string, before: number, frame: HTMLElement) => void }
}

/**
 * A frame that lets a wide table scroll sideways and makes its links open. It
 * does not know where the table came from. Mark a link to a note with the class
 * `wikilink` and the link's text in `data-link`.
 */
export function tableFrame(content: DocumentFragment, actions: TableActions, onResize: () => void): HTMLElement {
  const frame = document.createElement('div')
  frame.className = 'cm-table md-rendered'
  for (const image of content.querySelectorAll('img')) {
    // Only pictures kept with the note load. Others would come from elsewhere.
    if (!image.dataset.figureId) image.replaceWith(image.alt)
    else image.addEventListener('load', onResize, { once: true })
  }
  for (const link of content.querySelectorAll('a')) {
    const note = link.dataset.link
    if (note === undefined) {
      link.classList.add('cm-md-link')
      link.title ||= link.getAttribute('href') ?? ''
      continue
    }
    link.href = '#' // so the keyboard can reach it
    link.classList.add('cm-wikilink')
    if (actions.linkExists && !actions.linkExists(note)) {
      link.classList.add('is-ghost')
      link.title = 'This note does not exist yet'
    }
  }
  // In Live, Tab leaves the note. The text of the table has the same links.
  if (actions.live) {
    frame.tabIndex = -1
    for (const el of content.querySelectorAll<HTMLElement>('a, [tabindex]')) el.tabIndex = -1
  }
  frame.append(content)

  const openFigure = (target: Element): boolean => {
    if (!(target instanceof HTMLImageElement) || !target.dataset.figureId) return false
    actions.figures?.open(target.dataset.figureId, target.alt || 'Figure', Number(target.dataset.occurrence ?? 0), frame)
    return true
  }
  frame.addEventListener('click', (e) => {
    const target = e.target as Element
    const link = target.closest('a')
    if (!link && !openFigure(target)) return
    e.preventDefault()
    if (link?.dataset.link !== undefined) actions.openLink?.(link.dataset.link)
    else if (link) actions.openUrl?.(link.getAttribute('href') ?? '')
  })
  frame.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && openFigure(e.target as Element)) e.preventDefault()
  })
  return frame
}

/** Where the text of a cell starts in its line. A `|` after a backslash is text. */
export function cellStart(line: string, column: number): number {
  let at = /^[ \t>]*\|?/.exec(line)![0].length
  for (let i = 0; i < column; i++) {
    const cell = /^(?:\\.|[^\\|])*\|/.exec(line.slice(at))
    if (!cell) return line.length
    at += cell[0].length
  }
  return at + /^[ \t]*/.exec(line.slice(at))![0].length
}

interface MarkdownTable {
  from: number
  to: number
  /** The exact text of its lines. */
  text: string
  /** How many lists it is inside, as a width. */
  indent: number
}

/** The second line of a table only sets the alignment and has no row. */
const rowOfLine = (line: number): number => Math.max(0, line - 1)
const lineOfRow = (row: number): number => (row === 0 ? 0 : row + 1)
const lineAt = (text: string, offset: number): number => text.slice(0, offset).split('\n').length - 1
const lineStart = (text: string, line: number): number =>
  text.split('\n').slice(0, line).reduce((sum, l) => sum + l.length + 1, 0)

class TableWidget extends WidgetType {
  constructor(
    readonly table: MarkdownTable,
    /** The note's `[name]: address` lines, which links in the table can use. */
    readonly definitions: string,
    readonly actions: TableActions,
    /** The first and last row the selection touches. */
    readonly selected: readonly [number, number] | null
  ) {
    super()
  }
  private sameTable(other: TableWidget): boolean {
    // Live and Reading have actions of their own, so neither takes over a table
    // that the other one drew.
    return other.actions === this.actions && other.definitions === this.definitions &&
      other.table.text === this.table.text && other.table.indent === this.table.indent
  }
  eq(other: TableWidget): boolean {
    return this.sameTable(other) && String(other.selected) === String(this.selected)
  }
  updateDOM(dom: HTMLElement, _view: EditorView, from: WidgetType): boolean {
    if (!(from instanceof TableWidget) || !this.sameTable(from)) return false
    this.showSelected(dom)
    return true
  }
  private showSelected(dom: HTMLElement): void {
    const [first, last] = this.selected ?? [-1, -1]
    dom.querySelectorAll('tr').forEach((row, i) => row.classList.toggle('is-selected', i >= first && i <= last))
  }
  get estimatedHeight(): number {
    return (this.table.text.split('\n').length - 1) * 36 + 16
  }
  toDOM(view: EditorView): HTMLElement {
    const { actions, table } = this
    const source = table.text.replace(/^[ \t>]+/gm, '')
    const template = document.createElement('template')
    template.innerHTML = renderMarkdown(`${source}\n\n${this.definitions}`, actions.figures && { path: actions.figures.path })
    const frame = tableFrame(template.content, actions, () => view.requestMeasure())
    if (table.indent) frame.style.setProperty('--list-indent', String(table.indent))
    this.showSelected(frame)

    if (actions.live) {
      frame.addEventListener('mousedown', (e) => {
        const target = e.target as Element
        const cell = target.closest<HTMLTableCellElement>('th, td')
        if (e.button !== 0 || !cell) return
        e.preventDefault()
        if (target.closest('a, [data-figure-id]')) return
        const line = lineOfRow([...frame.querySelectorAll('tr')].indexOf(cell.parentElement as HTMLTableRowElement))
        const start = lineStart(table.text, line)
        const head = view.posAtDOM(frame) + start + cellStart(table.text.slice(start).split('\n')[0], cell.cellIndex)
        view.dispatch({ selection: { anchor: e.shiftKey ? view.state.selection.main.anchor : head, head } })
        view.focus()
      })
    }
    // Copying some cells gives their text. Copying all of them gives the Markdown.
    frame.addEventListener('copy', (e) => {
      const cells = frame.querySelectorAll('th, td')
      const selection = getSelection()
      if (!cells.length || !e.clipboardData || !selection?.containsNode(cells[0], true) ||
        !selection.containsNode(cells[cells.length - 1], true)) return
      e.clipboardData.setData('text/plain', source)
      e.preventDefault()
    })
    return frame
  }
  /** Lets a jump to a place in a long table arrive at its row. */
  coordsAt(dom: HTMLElement, pos: number): Rect | null {
    const row = dom.querySelectorAll('tr')[rowOfLine(lineAt(this.table.text, pos))]
    if (!row) return null
    const { top, bottom, left } = row.getBoundingClientRect()
    return { top, bottom, left, right: left }
  }
}

interface Tables {
  tables: MarkdownTable[]
  definitions: string
  decorations: DecorationSet
}

const CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem'])

function findTables(state: EditorState): Omit<Tables, 'decorations'> {
  const tables: MarkdownTable[] = []
  const definitions: string[] = []
  const start = propertiesEnd(state)
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'LinkReference') definitions.push(state.sliceDoc(node.from, node.to))
      if (node.name === 'Table' && node.from >= start) {
        const first = state.doc.lineAt(node.from)
        const to = state.doc.lineAt(node.to).to
        // One that starts beside a bullet shares its line, so it stays text.
        if (/^[ \t>]*$/.test(state.sliceDoc(first.from, node.from))) {
          tables.push({ from: first.from, to, text: state.sliceDoc(first.from, to), indent: listDepth(node.node) })
        }
      }
      return CONTAINERS.has(node.name)
    }
  })
  return { tables, definitions: definitions.join('\n') }
}

/**
 * After an edit in a long note the parser may stop early and finish later. Until
 * then the tables past that point stay as they were, so they do not flicker.
 */
function keepUnparsed(
  state: EditorState, found: Omit<Tables, 'decorations'>, before: Tables, changes: ChangeDesc
): Omit<Tables, 'decorations'> {
  const parsed = syntaxTree(state).length
  if (parsed >= state.doc.length) return found
  const tables = found.tables.filter((table) => table.to < parsed)
  const last = tables.at(-1)?.to ?? -1
  for (const table of before.tables) {
    if (changes.touchesRange(table.from, table.to)) continue
    const from = changes.mapPos(table.from, 1)
    const to = changes.mapPos(table.to, -1)
    if (to >= parsed && from > last) tables.push({ ...table, from, to })
  }
  return { tables, definitions: before.definitions || found.definitions }
}

export const touches = (state: EditorState, from: number, to: number): boolean =>
  state.selection.ranges.some((range) => range.from <= to && range.to >= from)

function decorate(state: EditorState, tables: MarkdownTable[], definitions: string, actions: TableActions): DecorationSet {
  const out: Range<Decoration>[] = []
  for (const table of tables) {
    if (actions.live && touches(state, table.from, table.to)) continue
    const { from, to } = state.selection.main
    // A jump or a search can select words in a table that Reading keeps closed.
    const partly = from < to && from < table.to && to > table.from && (from > table.from || to < table.to)
    const row = (pos: number): number => rowOfLine(lineAt(table.text, Math.max(0, pos - table.from)))
    out.push(Decoration.replace({
      widget: new TableWidget(table, definitions, actions, partly ? [row(from), row(to)] : null),
      block: true
    }).range(table.from, table.to))
  }
  return Decoration.set(out)
}

export function tablePreview(actions: TableActions): Extension {
  const make = (state: EditorState, { tables, definitions }: Omit<Tables, 'decorations'>): Tables =>
    ({ tables, definitions, decorations: decorate(state, tables, definitions, actions) })
  const field = StateField.define<Tables>({
    create: (state) => make(state, findTables(state)),
    update(value: Tables, tr: Transaction): Tables {
      if (tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
        return make(tr.state, keepUnparsed(tr.state, findTables(tr.state), value, tr.changes))
      }
      return tr.selection ? make(tr.state, value) : value
    },
    provide: (f) => EditorView.decorations.from(f, (value) => value.decorations)
  })
  if (!actions.live) return field

  // CodeMirror moves up and down past a table. Stop in it instead, so that the
  // keyboard can edit it. From there the arrows go through its lines and out.
  const enter = (forward: boolean) => (view: EditorView): boolean => {
    const { state } = view
    const { main, ranges } = state.selection
    if (!main.empty || ranges.length > 1) return false
    const next = view.moveVertically(main, forward)
    const between = state.field(field).tables.filter((table) =>
      forward ? table.from > main.head && table.to <= next.head : table.to < main.head && table.from >= next.head)
    const table = forward ? between[0] : between.at(-1)
    if (!table) return false
    const line = state.doc.lineAt(forward ? table.from : table.to)
    const column = main.head - state.doc.lineAt(main.head).from
    view.dispatch({
      selection: EditorSelection.cursor(Math.min(line.from + column, line.to), undefined, undefined, next.goalColumn),
      scrollIntoView: true,
      userEvent: 'select'
    })
    return true
  }
  return [
    field,
    Prec.high(keymap.of([{ key: 'ArrowDown', run: enter(true) }, { key: 'ArrowUp', run: enter(false) }]))
  ]
}
