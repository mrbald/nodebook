import { parseFigurePath } from '@shared/figures'
import { figureUrl } from '@shared/figureUrl'
import { wikilinkAlias } from '@shared/markdown/wikilink'
import type { EditorState, Extension, Range } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType
} from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import { listSpans, MarkerWidget } from './lists'
import { DRAWN_PASSAGE, passageChanged, passageIn } from './passage'
import { tablePreview, touches } from './tables'

/**
 * Obsidian-style live preview in source mode, driven by the markdown syntax
 * tree (not regex). The raw markdown stays the one source of truth; we only
 * decorate. Because we walk the tree, emphasis/code markers inside fenced code
 * blocks, URLs, etc. are never mis-decorated.
 *
 * The defining behavior is reveal-on-cursor: when the selection touches a
 * decorated span we skip its decoration so the raw markdown shows and stays
 * editable in place.
 *
 * `computeSpans` is pure — state in, plain objects out — so it is unit-testable
 * in Node with no DOM. The view plugin maps spans to decorations and registers
 * only the *replacement* spans (pills, links, hidden markers) as atomic ranges;
 * styling marks must NOT be atomic, or the cursor couldn't move through them.
 */

export type OpenLink = (target: string) => void
export type OpenUrl = (url: string) => void

export type SpanKind =
  | 'pill'
  | 'figure'
  | 'link'
  | 'hide'
  | 'fenceline'
  | 'bold'
  | 'italic'
  | 'code'
  | 'codeblock'
  | 'heading'
  | 'listline'
  | 'marker'
  | 'markersource'

export interface DecoSpan {
  from: number
  to: number
  kind: SpanKind
  /** Wikilink target ('pill'), external URL ('link') or the text of a task ('marker'). */
  target?: string
  /** Display text for a 'link', or the bullet or number of a 'marker'. */
  label?: string
  /** Heading level 1-6 ('heading'). */
  level?: number
  /** How far the text of a list item is from the left ('listline'), or the width
   *  of its marks ('marker', 'markersource'), in multiples of the font size. */
  width?: number
  /** The state of a task box ('marker'). */
  checked?: boolean
}

const INNER_KIND: Record<string, SpanKind> = {
  StrongEmphasis: 'bold',
  Emphasis: 'italic',
  InlineCode: 'code'
}

/** Hide the marker children and the backslashes, style the content between them. */
function collectWrapped(
  state: EditorState,
  node: SyntaxNode,
  out: DecoSpan[],
  reveal: boolean
): void {
  if (reveal && touches(state, node.from, node.to)) return
  const marks: Array<[number, number]> = []
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name.endsWith('Mark')) marks.push([c.from, c.to])
    else if (c.name === 'Escape') marks.push([c.from, c.from + 1])
  }
  if (marks.length === 0) return
  for (const [f, t] of marks) out.push({ from: f, to: t, kind: 'hide' })
  for (let i = 1; i < marks.length; i++) {
    const [from, to] = [marks[i - 1][1], marks[i][0]]
    if (to > from) out.push({ from, to, kind: INNER_KIND[node.name] })
  }
}

/**
 * Reading mode: collapse the opening/closing ``` fence *lines* (via a line
 * decoration → `display:none`, the only way a plugin may hide a whole line — a
 * replace spanning the newline is forbidden), and style the body as a code block.
 */
function hideFences(state: EditorState, node: SyntaxNode, out: DecoSpan[]): void {
  const marks: SyntaxNode[] = []
  for (let c = node.firstChild; c; c = c.nextSibling) if (c.name === 'CodeMark') marks.push(c)
  if (marks.length === 0) {
    out.push({ from: node.from, to: node.to, kind: 'codeblock' })
    return
  }
  const openLine = state.doc.lineAt(marks[0].from)
  out.push({ from: openLine.from, to: openLine.from, kind: 'fenceline' })
  if (marks.length >= 2) {
    const closeLine = state.doc.lineAt(marks[marks.length - 1].from)
    const bodyFrom = openLine.to + 1
    if (bodyFrom < closeLine.from) out.push({ from: bodyFrom, to: closeLine.from, kind: 'codeblock' })
    out.push({ from: closeLine.from, to: closeLine.from, kind: 'fenceline' })
  } else if (openLine.to + 1 < node.to) {
    out.push({ from: openLine.to + 1, to: node.to, kind: 'codeblock' })
  }
}

/** Extract display text + URL from a Link / Autolink / bare URL node. */
function linkInfo(state: EditorState, node: SyntaxNode): { label: string; url: string } | null {
  if (node.name === 'Link' || node.name === 'Image') {
    const urlNode = node.getChild('URL')
    if (!urlNode) return null // reference-style link, leave raw
    const url = state.doc.sliceString(urlNode.from, urlNode.to).replace(/^<|>$/g, '')
    const marks: SyntaxNode[] = []
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.name === 'LinkMark') marks.push(c)
    }
    const label = marks.length >= 2 ? state.doc.sliceString(marks[0].to, marks[1].from) : url
    return { label: label || url, url }
  }
  // Autolink (<url>) or GFM bare URL.
  const text = state.doc.sliceString(node.from, node.to).replace(/^<|>$/g, '')
  return { label: text, url: text }
}

/**
 * Pure: given an editor state and the ranges to scan, return the decoration
 * spans, sorted by position with overlaps dropped (e.g. nested emphasis).
 */
export function computeSpans(
  state: EditorState,
  ranges: ReadonlyArray<{ from: number; to: number }>,
  reveal = true
): DecoSpan[] {
  const out: DecoSpan[] = []
  const tree = syntaxTree(state)

  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter: (ref) => {
        const name = ref.name

        if (name === 'Wikilink') {
          if (reveal && touches(state, ref.from, ref.to)) return false
          out.push({
            from: ref.from,
            to: ref.to,
            kind: 'pill',
            target: state.doc.sliceString(ref.from + 2, ref.to - 2).trim()
          })
          return false
        }

        // An open table shows its text as code, so that its columns line up.
        if (name === 'Table' && reveal &&
          touches(state, state.doc.lineAt(ref.from).from, state.doc.lineAt(ref.to).to)) {
          out.push({ from: ref.from, to: ref.to, kind: 'codeblock' })
          return false
        }

        const image = name === 'Image' ? ref.node : name === 'Link' ? ref.node.getChild('Image') : null
        if (image) {
          if (reveal && touches(state, ref.from, ref.to)) return false
          const info = linkInfo(state, image)
          const figure = info && parseFigurePath(info.url)
          if (info && figure) {
            out.push({ from: ref.from, to: ref.to, kind: 'figure', target: figure.id, label: info.label })
            return false
          }
          if (name === 'Image') return false
        }
        if (name === 'Link' || name === 'Autolink' || name === 'URL') {
          if (reveal && touches(state, ref.from, ref.to)) return false
          const info = linkInfo(state, ref.node)
          if (info) out.push({ from: ref.from, to: ref.to, kind: 'link', target: info.url, label: info.label })
          return false
        }

        if (name === 'FencedCode' || name === 'CodeBlock') {
          // Reading mode (reveal=false) hides the ``` fence lines and the info
          // string — "style only, no formatting symbols". Live/Code keep them.
          if (!reveal && name === 'FencedCode') hideFences(state, ref.node, out)
          else out.push({ from: ref.from, to: ref.to, kind: 'codeblock' })
          return false
        }

        // The backslash only says that the character after it is text.
        if (name === 'Escape') {
          if (!reveal || !touches(state, ref.from, ref.to)) out.push({ from: ref.from, to: ref.from + 1, kind: 'hide' })
          return false
        }

        if (name in INNER_KIND) {
          collectWrapped(state, ref.node, out, reveal)
          return false
        }

        const heading = /^ATXHeading(\d)$/.exec(name)
        if (heading) {
          const level = Number(heading[1])
          // Reading mode (reveal=false) hides the `#` marker too — "style only,
          // no formatting symbols". Live mode keeps it styled-but-visible so the
          // source stays honest while editing.
          const mark = ref.node.getChild('HeaderMark')
          if (!reveal && mark) {
            const ws = /^\s+/.exec(state.doc.sliceString(mark.to, ref.to))
            const contentFrom = mark.to + (ws ? ws[0].length : 0)
            if (contentFrom < ref.to) {
              out.push({ from: ref.from, to: contentFrom, kind: 'hide' })
              out.push({ from: contentFrom, to: ref.to, kind: 'heading', level })
            } else {
              out.push({ from: ref.from, to: ref.to, kind: 'heading', level })
            }
          } else {
            out.push({ from: ref.from, to: ref.to, kind: 'heading', level })
          }
        }

        return undefined
      }
    })
  }

  out.sort((a, b) => a.from - b.from || a.to - b.to)

  const kept: DecoSpan[] = []
  let lastTo = -1
  for (const s of out) {
    if (s.from < lastTo) continue // drop overlaps instead of risking a RangeSet throw
    kept.push(s)
    lastTo = s.to
  }
  // Marks at the start of a line can sit inside another span, such as code in a list.
  return [...kept, ...listSpans(state, ranges, (from, to) => reveal && touches(state, from, to))]
    .sort((a, b) => a.from - b.from || a.to - b.to)
}

// --- span -> decoration mapping (the only DOM-aware part) ------------------

class WikilinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly ghost: boolean,
    readonly onOpen?: OpenLink
  ) {
    super()
  }
  eq(other: WikilinkWidget): boolean {
    return other.target === this.target && other.ghost === this.ghost
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = this.ghost ? 'cm-wikilink is-ghost' : 'cm-wikilink'
    el.textContent = wikilinkAlias(this.target) ?? this.target
    el.dataset.target = this.target
    if (this.ghost) el.title = 'This note does not exist yet'
    if (this.onOpen) {
      el.addEventListener('mousedown', (e) => {
        e.preventDefault()
        this.onOpen?.(this.target)
      })
    }
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}

class LinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly url: string,
    readonly onOpenUrl?: OpenUrl
  ) {
    super()
  }
  eq(other: LinkWidget): boolean {
    return other.label === this.label && other.url === this.url
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-md-link'
    el.textContent = this.label
    el.title = this.url
    if (this.onOpenUrl) {
      el.addEventListener('mousedown', (e) => {
        e.preventDefault()
        this.onOpenUrl?.(this.url)
      })
    }
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}

export interface EditorFigures {
  path: string
  open: (id: string, label: string, occurrence: number) => void
}

/** How many times a picture is placed in the note before `end`. */
function figuresBefore(state: EditorState, id: string, end: number): number {
  let count = 0
  syntaxTree(state).iterate({ to: end, enter: (node) => {
    if (node.from >= end || node.name !== 'Image') return
    const info = linkInfo(state, node.node)
    if (info && parseFigurePath(info.url)?.id === id) count++
  } })
  return count
}

class FigureWidget extends WidgetType {
  constructor(readonly id: string, readonly label: string, readonly scope: EditorFigures, readonly from: number) { super() }
  eq(other: FigureWidget): boolean {
    return this.id === other.id && this.label === other.label && this.scope.path === other.scope.path && this.from === other.from
  }
  toDOM(view: EditorView): HTMLElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'cm-source-figure'
    button.setAttribute('aria-label', `View figure · ${this.label}`)
    const image = document.createElement('img')
    image.alt = this.label
    image.loading = 'lazy'
    image.addEventListener('load', () => view.requestMeasure(), { once: true })
    image.src = figureUrl(this.scope.path, this.id)
    button.append(image)
    button.addEventListener('click', () => {
      this.scope.open(this.id, this.label, figuresBefore(view.state, this.id, this.from))
    })
    return button
  }
}

const HIDE = Decoration.replace({})
const FENCE_LINE = Decoration.line({ class: 'cm-fence-hidden' })
const MARK_BOLD = Decoration.mark({ class: 'cm-md-bold' })
const MARK_ITALIC = Decoration.mark({ class: 'cm-md-italic' })
const MARK_CODE = Decoration.mark({ class: 'cm-md-code' })
const MARK_CODEBLOCK = Decoration.mark({ class: 'cm-code-block' })
const headingMarks: Record<number, Decoration> = {}
function headingMark(level: number): Decoration {
  return (headingMarks[level] ??= Decoration.mark({ class: `cm-md-h${level}` }))
}

function spanToDecoration(
  s: DecoSpan,
  reveal: boolean,
  onOpen?: OpenLink,
  onOpenUrl?: OpenUrl,
  linkExists?: (target: string) => boolean,
  figures?: EditorFigures
): Decoration | null {
  switch (s.kind) {
    case 'figure':
      return figures ? Decoration.replace({ widget: new FigureWidget(s.target!, s.label || 'Figure', figures, s.from) }) : null
    case 'pill': {
      const target = s.target ?? ''
      const ghost = linkExists ? !linkExists(target) : false
      return Decoration.replace({ widget: new WikilinkWidget(target, ghost, onOpen) })
    }
    case 'link':
      return Decoration.replace({ widget: new LinkWidget(s.label ?? '', s.target ?? '', onOpenUrl) })
    case 'hide':
      return HIDE
    case 'fenceline':
      return FENCE_LINE
    case 'bold':
      return MARK_BOLD
    case 'italic':
      return MARK_ITALIC
    case 'code':
      return MARK_CODE
    case 'codeblock':
      return MARK_CODEBLOCK
    case 'heading':
      return headingMark(s.level ?? 1)
    case 'listline':
      return Decoration.line({ class: 'cm-list-line', attributes: { style: `--list-indent: ${s.width}` } })
    case 'marker': {
      const widget = new MarkerWidget(s.label ?? '', s.width ?? 0, s.checked, s.target ?? '', reveal)
      return s.from < s.to ? Decoration.replace({ widget }) : Decoration.widget({ widget, side: -1 })
    }
    case 'markersource':
      return Decoration.mark({ class: 'cm-list-source', attributes: { style: `--list-width: ${s.width}` } })
  }
}

const ATOMIC: ReadonlySet<SpanKind> = new Set<SpanKind>(['pill', 'link', 'figure', 'hide', 'marker'])

/** Shown in place of their text. */
const DRAWN: ReadonlySet<SpanKind> = new Set<SpanKind>(['pill', 'link', 'figure'])

interface Built {
  decorations: DecorationSet
  atomic: DecorationSet
}

function build(
  view: EditorView,
  onOpen?: OpenLink,
  onOpenUrl?: OpenUrl,
  reveal = true,
  linkExists?: (target: string) => boolean,
  figures?: EditorFigures
): Built {
  const spans = computeSpans(view.state, view.visibleRanges, reveal)
  const decorations: Range<Decoration>[] = []
  const atomic: Range<Decoration>[] = []
  for (const s of spans) {
    const deco = spanToDecoration(s, reveal, onOpen, onOpenUrl, linkExists, figures)
    if (!deco) continue
    const range = deco.range(s.from, s.to)
    decorations.push(range)
    // A passage that starts before the link is marked around it already.
    if (DRAWN.has(s.kind) && (passageIn(view.state, s)?.from ?? s.from) > s.from) {
      decorations.push(DRAWN_PASSAGE.range(s.from, s.to))
    }
    if (ATOMIC.has(s.kind) && s.from < s.to) atomic.push(range)
  }
  return { decorations: Decoration.set(decorations, true), atomic: Decoration.set(atomic, true) }
}

/**
 * @param reveal  when true (Live mode) the span under the selection is left raw
 *   so you edit the source in place; when false (Reading mode) markers stay
 *   hidden regardless of the cursor.
 */
export function livePreview(
  onOpen?: OpenLink,
  onOpenUrl?: OpenUrl,
  reveal = true,
  linkExists?: (target: string) => boolean,
  figures?: EditorFigures
): Extension {
  const inline = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      atomic: DecorationSet
      constructor(view: EditorView) {
        const built = build(view, onOpen, onOpenUrl, reveal, linkExists, figures)
        this.decorations = built.decorations
        this.atomic = built.atomic
      }
      update(u: ViewUpdate): void {
        // Also rebuild when the background parser advances (the syntax tree
        // changed) — otherwise late-parsed nodes (e.g. a FencedCode in a larger
        // doc) keep their stale decoration until some other update fires.
        if (
          u.docChanged ||
          u.viewportChanged ||
          (reveal && u.selectionSet) ||
          u.transactions.some(passageChanged) ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        ) {
          const built = build(u.view, onOpen, onOpenUrl, reveal, linkExists, figures)
          this.decorations = built.decorations
          this.atomic = built.atomic
        }
      }
    },
    {
      decorations: (v) => v.decorations,
      provide: (plugin) =>
        EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none)
    }
  )

  return [inline, tablePreview({
    live: reveal,
    openLink: onOpen,
    openUrl: onOpenUrl,
    linkExists,
    figures: figures && {
      path: figures.path,
      open: (id, label, before, frame) => {
        const view = EditorView.findFromDOM(frame)
        if (view) figures.open(id, label, before + figuresBefore(view.state, id, view.posAtDOM(frame)))
      }
    }
  })]
}
