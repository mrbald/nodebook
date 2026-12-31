import { syntaxTree } from '@codemirror/language'
import {
  EditorSelection, Facet, Prec, StateField, type ChangeDesc, type EditorState, type Extension, type Range, type Transaction
} from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, keymap, type Rect, WidgetType } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { renderMarkdown, tableLines } from '../markdownRender'
import { propertiesEnd } from './headings'
import { listDepth } from './lists'
import { markPassage, passageChanged, passageIn } from './passage'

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

/**
 * Where the text of a cell starts in its line. As in print, a `|` right after a
 * backslash is text, whatever comes before the backslash. A row can have fewer
 * cells than its table: the place for the next one is after a closing `|`. For a
 * cell further on, or without that `|`, there is no place: what the reader types
 * would land in another cell.
 */
export function cellStart(line: string, column: number): number | null {
  let at = /^[ \t>]*\|?/.exec(line)![0].length
  for (let i = 0; i < column; i++) {
    let bar = line.indexOf('|', at)
    while (bar > at && line[bar - 1] === '\\') bar = line.indexOf('|', bar + 1)
    if (bar < 0) return null
    at = bar + 1
  }
  return at + /^[ \t]*/.exec(line.slice(at))![0].length
}

interface MarkdownTable {
  from: number
  to: number
  /** The exact text of its lines. */
  text: string
  /** The same lines without the marks of the quotes and lists around them. */
  source: string
  /** How many lists it is inside, as a width. */
  indent: number
}

/** The second line of a table only sets the alignment and has no row. */
const rowOfLine = (line: number): number => Math.max(0, line - 1)
export const lineOfRow = (row: number): number => (row === 0 ? 0 : row + 1)
const lineAt = (text: string, offset: number): number => text.slice(0, offset).split('\n').length - 1
const lineStart = (text: string, line: number): number =>
  text.split('\n').slice(0, line).reduce((sum, l) => sum + l.length + 1, 0)

type Rows = readonly [number, number]

class TableWidget extends WidgetType {
  constructor(
    readonly table: MarkdownTable,
    /** The note's `[name]: address` lines, which links in the table can use. */
    readonly definitions: string,
    readonly actions: TableActions,
    /** The first and last row the selection touches. */
    readonly selected: Rows | null,
    /** The first and last row of the passage the reader came for. */
    readonly passage: Rows | null
  ) {
    super()
  }
  private sameTable(other: TableWidget): boolean {
    // Live and Reading have actions of their own, so neither takes over a table
    // that the other one drew.
    return other.actions === this.actions && other.definitions === this.definitions &&
      other.table.text === this.table.text && other.table.source === this.table.source && other.table.indent === this.table.indent
  }
  eq(other: TableWidget): boolean {
    return this.sameTable(other) && String(other.selected) === String(this.selected) &&
      String(other.passage) === String(this.passage)
  }
  updateDOM(dom: HTMLElement, _view: EditorView, from: WidgetType): boolean {
    if (!(from instanceof TableWidget) || !this.sameTable(from)) return false
    this.showRows(dom)
    return true
  }
  private showRows(dom: HTMLElement): void {
    const has = (rows: Rows | null, i: number): boolean => !!rows && i >= rows[0] && i <= rows[1]
    dom.querySelectorAll('tr').forEach((row, i) => {
      row.classList.toggle('is-selected', has(this.selected, i))
      markPassage(row, has(this.passage, i))
    })
  }
  get estimatedHeight(): number {
    return (this.table.text.split('\n').length - 1) * 36 + 16
  }
  toDOM(view: EditorView): HTMLElement {
    const { actions, table } = this
    const template = document.createElement('template')
    template.innerHTML = renderMarkdown(`${table.source}\n\n${this.definitions}`, actions.figures && { path: actions.figures.path })
    const frame = tableFrame(template.content, actions, () => view.requestMeasure())
    if (table.indent) frame.style.setProperty('--list-indent', String(table.indent))
    this.showRows(frame)

    if (actions.live) {
      frame.addEventListener('mousedown', (e) => {
        const target = e.target as Element
        const cell = target.closest<HTMLTableCellElement>('th, td')
        if (e.button !== 0 || !cell) return
        e.preventDefault()
        if (target.closest('a, [data-figure-id]')) return
        const line = lineOfRow([...frame.querySelectorAll('tr')].indexOf(cell.parentElement as HTMLTableRowElement))
        const start = lineStart(table.text, line)
        const column = cellStart(table.text.slice(start).split('\n')[0], cell.cellIndex)
        if (column !== null) {
          const head = view.posAtDOM(frame) + start + column
          view.dispatch({ selection: { anchor: e.shiftKey ? view.state.selection.main.anchor : head, head } })
        }
        view.focus()
      })
    }
    // Copying some of the table gives its text. Copying all of it gives the
    // Markdown, without the spaces that put it in a list.
    frame.addEventListener('copy', (e) => {
      if (!e.clipboardData || !coversTable(frame, getSelection())) return
      e.clipboardData.setData('text/plain', table.text.replace(/^[ \t]+/gm, ''))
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

/** Whether a selection leaves out nothing of a table, and nothing but the table. */
function coversTable(frame: HTMLElement, selection: Selection | null): boolean {
  const cells = frame.querySelectorAll('th, td')
  if (!cells.length || !selection?.rangeCount) return false
  if (!selection.containsNode(cells[0], true) || !selection.containsNode(cells[cells.length - 1], true)) return false
  const range = selection.getRangeAt(0)
  if (!frame.contains(range.startContainer) || !frame.contains(range.endContainer)) return false
  const before = document.createRange()
  before.selectNodeContents(frame)
  before.setEnd(range.startContainer, range.startOffset)
  const after = document.createRange()
  after.selectNodeContents(frame)
  after.setStart(range.endContainer, range.endOffset)
  return [before, after].every((rest) => {
    const left = rest.cloneContents()
    return !left.textContent!.trim() && !left.querySelector('img')
  })
}

interface Tables {
  tables: MarkdownTable[]
  definitions: string
  decorations: DecorationSet
  /** Whether print agrees about a table, so that it is asked once for each text. */
  agreed: Map<string, boolean>
}

export const CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem'])

/** The start of a line with its tabs as spaces, as Markdown measures them. */
function untab(start: string): string {
  let out = ''
  for (const char of start) out += char === '\t' ? ' '.repeat(4 - out.length % 4) : char
  return out
}

/**
 * Lines of a table as they would be outside the quotes and lists around it. Other
 * indentation stays, because it can end the table. Null for a line that is not
 * inside them all.
 */
function outsideContainers(state: EditorState, table: SyntaxNode): (line: string) => string | null {
  let quotes = 0
  let item: SyntaxNode | null = null
  for (let n = table.parent; n; n = n.parent) {
    if (n.name === 'Blockquote') quotes++
    else if (n.name === 'ListItem' && !quotes) item ??= n
  }
  let indent = 0
  if (item) {
    const line = state.doc.lineAt(item.from)
    const end = item.firstChild!.to - line.from
    const [, space, rest] = /^([ \t]*)(.?)/.exec(line.text.slice(end))!
    const mark = untab(line.text.slice(0, end))
    const gap = untab(line.text.slice(0, end) + space).length - mark.length
    // Only the marks of lists and quotes stand before the item.
    const quote = / *> ?(?=[^>]*$)/.exec(mark)
    indent = mark.length + (rest && gap <= 4 ? gap : 1) - (quote ? quote.index + quote[0].length : 0)
  }
  const container = new RegExp(`^(?: *> ?){${quotes}} {${indent}}`)
  return (line) => {
    const start = /^[ \t>]*/.exec(line)![0]
    const plain = untab(start) + line.slice(start.length)
    const marks = container.exec(plain)
    return marks && plain.slice(marks[0].length)
  }
}

/** Print reads a table right under the text of a list item or a quote as more of
 *  that text. It needs a blank line first. */
function continuesText(state: EditorState, table: SyntaxNode): boolean {
  let last = table.prevSibling
  let inside = false
  while (last && (last.name === 'QuoteMark' || CONTAINERS.has(last.name))) {
    inside ||= last.name !== 'QuoteMark'
    last = last.name === 'QuoteMark' ? last.prevSibling : last.lastChild
  }
  return !!last && inside && /^(?:Paragraph|Task)$/.test(last.name) &&
    state.doc.lineAt(last.to).to + 1 === state.doc.lineAt(table.from).from
}

function findTables(state: EditorState, known?: Tables['agreed']): Omit<Tables, 'decorations'> {
  const tables: MarkdownTable[] = []
  const definitions: string[] = []
  const agreed: Tables['agreed'] = new Map()
  /** The editor and print can end a table in different places, and what only one
   *  of them shows would be missing from the other. Such a table stays text. */
  const agrees = (lines: string[], next: string | null): boolean => {
    const key = [...lines, next ?? ''].join('\n')
    const same = agreed.get(key) ?? known?.get(key) ?? tableLines(key) === lines.length
    agreed.set(key, same)
    return same
  }
  const start = propertiesEnd(state)
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'LinkReference') definitions.push(state.sliceDoc(node.from, node.to))
      if (node.name === 'Table' && node.from >= start) {
        const first = state.doc.lineAt(node.from)
        const to = state.doc.lineAt(node.to).to
        // One that starts beside a bullet shares its line, so it stays text.
        if (/^[ \t>]*$/.test(state.sliceDoc(first.from, node.from))) {
          const text = state.sliceDoc(first.from, to)
          const plain = outsideContainers(state, node.node)
          const lines = text.split('\n').map(plain)
          const next = to < state.doc.length ? plain(state.doc.lineAt(to + 1).text) : null
          if (!continuesText(state, node.node) && lines.every((line) => line !== null) && agrees(lines, next)) {
            tables.push({ from: first.from, to, text, source: lines.join('\n'), indent: listDepth(node.node) })
          }
        }
      }
      return CONTAINERS.has(node.name)
    }
  })
  return { tables, definitions: definitions.join('\n'), agreed }
}

const parsedAll = (state: EditorState): boolean => syntaxTree(state).length >= state.doc.length

/**
 * After an edit in a long note the parser may stop early and finish later. Until
 * then the blocks past that point stay as they were, so they do not flicker.
 */
export function keepUnparsed<Block extends { from: number; to: number }>(
  state: EditorState, found: Block[], before: Block[], changes: ChangeDesc
): Block[] {
  if (parsedAll(state)) return found
  const parsed = syntaxTree(state).length
  const blocks = found.filter((block) => block.to < parsed)
  const last = blocks.at(-1)?.to ?? -1
  for (const block of before) {
    if (changes.touchesRange(block.from, block.to)) continue
    const from = changes.mapPos(block.from, 1)
    const to = changes.mapPos(block.to, -1)
    if (to >= parsed && from > last) blocks.push({ ...block, from, to })
  }
  return blocks
}

/** Finds the blocks that a widget covers in Live, for the arrow keys to stop in. */
export const closedBlocks = Facet.define<(state: EditorState) => readonly { from: number; to: number }[]>()

export const touches = (state: EditorState, from: number, to: number): boolean =>
  state.selection.ranges.some((range) => range.from <= to && range.to >= from)

function decorate(state: EditorState, tables: MarkdownTable[], definitions: string, actions: TableActions): DecorationSet {
  const out: Range<Decoration>[] = []
  for (const table of tables) {
    if (actions.live && touches(state, table.from, table.to)) continue
    const { from, to } = state.selection.main
    // A search in the note can select words in a table that Reading keeps closed.
    const partly = from < to && from < table.to && to > table.from && (from > table.from || to < table.to)
    const row = (pos: number): number => rowOfLine(lineAt(table.text, Math.max(0, pos - table.from)))
    const passage = passageIn(state, table)
    out.push(Decoration.replace({
      widget: new TableWidget(table, definitions, actions,
        partly ? [row(from), row(to)] : null, passage && [row(passage.from), row(passage.to - 1)]),
      block: true
    }).range(table.from, table.to))
  }
  return Decoration.set(out)
}

export function tablePreview(actions: TableActions): Extension {
  const make = (state: EditorState, found: Omit<Tables, 'decorations'>): Tables =>
    ({ ...found, decorations: decorate(state, found.tables, found.definitions, actions) })
  const field = StateField.define<Tables>({
    create: (state) => make(state, findTables(state)),
    update(value: Tables, tr: Transaction): Tables {
      if (tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
        const found = findTables(tr.state, value.agreed)
        return make(tr.state, {
          tables: keepUnparsed(tr.state, found.tables, value.tables, tr.changes),
          definitions: (!parsedAll(tr.state) && value.definitions) || found.definitions,
          agreed: found.agreed
        })
      }
      return tr.selection || passageChanged(tr) ? make(tr.state, value) : value
    },
    provide: (f) => EditorView.decorations.from(f, (value) => value.decorations)
  })
  if (!actions.live) return field

  // CodeMirror moves up and down past a table or a list of notes. Stop in it
  // instead, so that the keyboard can edit it. From there the arrows go through its lines and out.
  const enter = (forward: boolean) => (view: EditorView): boolean => {
    const { state } = view
    const { main, ranges } = state.selection
    if (!main.empty || ranges.length > 1) return false
    const next = view.moveVertically(main, forward)
    const between = state.facet(closedBlocks).flatMap((find) => find(state)).filter((block) =>
      forward ? block.from > main.head && block.to <= next.head : block.to < main.head && block.from >= next.head)
      .sort((a, b) => a.from - b.from)
    const block = forward ? between[0] : between.at(-1)
    if (!block) return false
    const line = state.doc.lineAt(forward ? block.from : block.to)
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
    closedBlocks.of((state) => state.field(field).tables),
    Prec.high(keymap.of([{ key: 'ArrowDown', run: enter(true) }, { key: 'ArrowUp', run: enter(false) }]))
  ]
}
