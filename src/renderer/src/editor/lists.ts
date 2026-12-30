import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { type EditorView, WidgetType } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import type { DecoSpan } from './livePreview'
import { propertiesEnd } from './headings'

/**
 * Bullets, numbers and task boxes. A list stays ordinary lines of text. The
 * marks at the start of each line sit in a box as wide as the list is deep, and
 * the line hangs from the end of that box, so wrapped text lines up under it.
 * The box keeps its width when the cursor shows the marks as text.
 */

/** Widths are in multiples of the editor's font size. */
const COLUMN = 1.7
const DIGIT = 0.62
const TASK_BOX = 1.5
const QUOTE_MARK = 0.6
const BULLETS = ['•', '◦', '▪']

interface NumberedList {
  numbers: Map<number, number>
  column: number
}

interface Place {
  item: SyntaxNode
  /** How far the text of the item is from the left. */
  indent: number
  /** Lists around the text, the item's own included. */
  depth: number
  /** Quotes around the item. */
  quotes: number
  code: boolean
}

const spaces = (text: string, at: number): number => /^[ \t]*/.exec(text.slice(at))![0].length

/** What the list marks on the given lines look like, as plain objects. */
export function listSpans(
  state: EditorState,
  ranges: ReadonlyArray<{ from: number; to: number }>,
  open: (from: number, to: number) => boolean
): DecoSpan[] {
  const tree = syntaxTree(state)
  const start = propertiesEnd(state)
  const out: DecoSpan[] = []
  const lists = new Map<number, NumberedList>()

  // Numbered as in print: from the first number up, whatever the others say.
  const numbered = (list: SyntaxNode): NumberedList => {
    const known = lists.get(list.from)
    if (known) return known
    const numbers = new Map<number, number>()
    let next = parseInt(state.sliceDoc(list.from, list.from + 10), 10)
    for (let item = list.firstChild; item; item = item.nextSibling) {
      if (item.name === 'ListItem') numbers.set(item.from, next++)
    }
    const column = Math.max(COLUMN, String(next - 1).length * DIGIT + 0.8)
    const made = { numbers, column }
    lists.set(list.from, made)
    return made
  }
  /** Whether the text beside the mark is a task. One further down is not. */
  const isTask = (item: SyntaxNode): boolean => {
    const text = item.firstChild?.nextSibling
    return text?.name === 'Task' && text.from <= state.doc.lineAt(item.from).to
  }
  const width = (item: SyntaxNode): number =>
    item.parent?.name === 'OrderedList' ? numbered(item.parent).column + (isTask(item) ? TASK_BOX : 0) : COLUMN

  /** Null outside a list, and in a table, which is shown as a whole. */
  const placeOf = (node: SyntaxNode): Place | null => {
    let place: Place | null = null
    let code = false
    for (let n: SyntaxNode | null = node; n; n = n.parent) {
      if (n.name === 'Table') return null
      if (n.name === 'ListItem') {
        place ??= { item: n, indent: 0, depth: 0, quotes: 0, code }
        place.indent += width(n)
        place.depth++
      } else if (n.name === 'Blockquote' && place) place.quotes++
      else if (n.name === 'FencedCode' || n.name === 'CodeBlock') code = true
    }
    return place
  }

  /** How many characters after the quote marks the item's text starts. */
  const textColumn = (item: SyntaxNode, quotes: number): number => {
    const line = state.doc.lineAt(item.from)
    const mark = item.firstChild!.to - line.from
    const gap = spaces(line.text, mark)
    return mark + (gap > 4 ? 1 : gap) - afterQuotes(line.text, quotes)
  }
  const afterQuotes = (text: string, quotes: number): number =>
    new RegExp(`^(?:[ \\t]*>){0,${quotes}}`).exec(text)![0].length

  let last = -1
  for (const range of ranges) {
    for (let pos = range.from; pos <= range.to;) {
      const line = state.doc.lineAt(pos)
      pos = line.to + 1
      if (line.from <= last || line.from < start) continue
      last = line.from

      const skip = (at: number): number => at + /^[ \t>]*/.exec(line.text.slice(at))![0].length
      let at = skip(0)
      if (at >= line.length) continue
      // Code can have a tree of its own, with lists of its own. `resolve` stays out.
      let node = tree.resolve(line.from + at, 1)
      let place = placeOf(node)
      if (!place) continue

      if (node.name !== 'ListMark') {
        const from = afterQuotes(line.text, place.quotes)
        const gap = spaces(line.text, from)
        const to = from + (place.code ? Math.min(gap, textColumn(place.item, place.quotes)) : gap)
        out.push(
          { from: line.from, to: line.from, kind: 'listline', width: place.indent + place.quotes * QUOTE_MARK },
          {
            from: line.from + from, to: line.from + to, width: place.indent, label: '',
            kind: to > from && open(line.from + from, line.from + to) ? 'markersource' : 'marker'
          }
        )
        continue
      }

      // One line can start several items, as in `- 1. text`.
      const marks: DecoSpan[] = []
      let used = 0
      let hang = 0
      let end = 0
      while (place && node.name === 'ListMark') {
        const item = node.parent!
        const from = Math.max(at - /[ \t]*$/.exec(line.text.slice(0, at))![0].length, end)
        let to = node.to - line.from
        const gap = spaces(line.text, to)
        to += gap > 4 ? 1 : gap
        const list = item.parent!
        const mark: DecoSpan = {
          from: line.from + from, to: 0, kind: 'marker', width: place.indent - used,
          label: list.name === 'OrderedList'
            ? `${numbered(list).numbers.get(item.from)}${line.text[node.to - line.from - 1]}`
            : BULLETS[Math.min(place.depth, BULLETS.length) - 1]
        }
        if (isTask(item)) {
          mark.checked = line.text[to + 1] !== ' '
          if (list.name === 'BulletList') mark.label = ''
          to += 3 + spaces(line.text, to + 3)
          mark.target = line.text.slice(to)
        }
        mark.to = line.from + to
        if (open(mark.from, mark.to)) mark.kind = 'markersource'
        marks.push(mark)
        end = to
        used = place.indent
        hang = used + place.quotes * QUOTE_MARK
        at = skip(to)
        if (at >= line.length) break
        node = tree.resolve(line.from + at, 1)
        place = placeOf(node)
      }
      out.push({ from: line.from, to: line.from, kind: 'listline', width: hang }, ...marks)
    }
  }
  return out
}

/** How far a block inside lists is from the left, for a table in an item. */
export function listDepth(node: SyntaxNode): number {
  let depth = 0
  for (let n = node.parent; n; n = n.parent) if (n.name === 'ListItem') depth++
  return depth * COLUMN
}

/** Swap the character between the brackets, and nothing else. */
function toggleTask(view: EditorView, dom: HTMLElement): boolean {
  const { state } = view
  const from = view.posAtDOM(dom)
  const line = state.doc.lineAt(from)
  // The screen can be older than the text, so ask the parser again.
  let box = -1
  ensureSyntaxTree(state, line.to, 50)?.iterate({
    from, to: line.to, enter: (node) => { if (node.name === 'TaskMarker' && node.from >= from) box = node.from }
  })
  if (state.readOnly || box < 0) return false
  const now = state.sliceDoc(box, box + 3)
  // Undo returns to the cursor, so bring it here, as a click in the text would.
  view.dispatch({ selection: { anchor: line.to } })
  view.dispatch({
    changes: { from: box + 1, to: box + 2, insert: now === '[ ]' ? 'x' : ' ' },
    userEvent: 'input.toggle'
  })
  view.focus()
  return true
}

export class MarkerWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly width: number,
    /** The state of the task box, or undefined for an item without one. */
    readonly checked: boolean | undefined,
    readonly text: string,
    readonly live: boolean
  ) {
    super()
  }
  eq(other: MarkerWidget): boolean {
    return this.sameShape(other) && other.checked === this.checked && other.text === this.text
  }
  private sameShape(other: MarkerWidget): boolean {
    return other.label === this.label && other.width === this.width && other.live === this.live &&
      (other.checked === undefined) === (this.checked === undefined)
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-list-mark'
    el.style.setProperty('--list-width', String(this.width))
    el.textContent = this.label
    if (this.checked === undefined) return el
    const box = document.createElement('input')
    box.type = 'checkbox'
    if (this.label) box.className = 'is-after-number'
    box.disabled = !this.live
    // In Live, Tab leaves the note, and the keyboard edits the text instead.
    box.tabIndex = -1
    box.addEventListener('mousedown', (e) => e.preventDefault())
    box.addEventListener('click', () => {
      if (!toggleTask(view, el)) box.checked = !box.checked
    })
    el.append(box)
    this.show(box)
    return el
  }
  private show(box: HTMLInputElement): void {
    box.checked = !!this.checked
    box.setAttribute('aria-label', this.text || 'Task')
  }
  updateDOM(dom: HTMLElement, _view: EditorView, from: WidgetType): boolean {
    if (!(from instanceof MarkerWidget) || !this.sameShape(from)) return false
    const box = dom.querySelector('input')
    if (box) this.show(box)
    return true
  }
  ignoreEvent(event: Event): boolean {
    return event.target instanceof HTMLInputElement
  }
}
