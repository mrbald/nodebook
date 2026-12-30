import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import type { SyntaxNode, Tree } from '@lezer/common'
import { startsHeader } from '@shared/markdown/noteHeader'

/**
 * The note's headings, read from the editor's own syntax tree. React gets the
 * list and the heading at the cursor, and can only ask to go to one.
 */

export interface Heading {
  level: number
  /** The words of the heading, without Markdown marks. */
  text: string
}

export interface Outline {
  headings: Heading[]
  /** The heading the cursor is under, or -1 above the first one. */
  current: number
}

/** A place in the outline, or the words after `#` in a link. */
export type HeadingTarget = number | string

interface PlacedHeading extends Heading {
  from: number
}

const HEADING = /^(?:ATX|Setext)Heading(\d)$/
const MARK = /^(?:HeaderMark|EmphasisMark|CodeMark|LinkMark|StrikethroughMark|LinkTitle|LinkLabel|HTMLTag|Comment)$/

function headingText(state: EditorState, heading: SyntaxNode): string {
  let text = ''
  let at = heading.from
  const replace = (from: number, to: number, shown = ''): false => {
    text += state.sliceDoc(at, from) + shown
    at = to
    return false
  }
  heading.cursor().iterate((node) => {
    if (node.name === 'Wikilink') {
      const [target, alias] = state.sliceDoc(node.from + 2, node.to - 2).split('|')
      return replace(node.from, node.to, alias ?? target)
    }
    if (node.name === 'Escape') return replace(node.from, node.from + 1)
    // Plain words in square brackets also parse as a link, one that goes nowhere.
    if (node.name === 'Link' && !node.node.getChild('URL') && !node.node.getChild('LinkLabel')) return false
    // A bare address is a URL too, but there it is the text.
    const linked = node.name === 'URL' && /^(?:Link|Image)$/.test(node.node.parent?.name ?? '')
    if (linked || MARK.test(node.name)) return replace(node.from, node.to)
    return undefined
  })
  return (text + state.sliceDoc(at, heading.to)).replace(/\s+/g, ' ').trim()
}

/** Where the block of properties at the top ends. Its closing `---` would
 *  otherwise turn the last property into a heading. This runs on every key, so a
 *  note that only starts with a rule is not read to its end. */
export function propertiesEnd(state: EditorState): number {
  const fence = /^---[ \t]*$/
  const lines = state.doc.iterLines()
  let end = lines.next().value.length
  if (!fence.test(state.doc.line(1).text)) return 0
  let real: boolean | undefined
  for (const line of lines) {
    end += line.length + 1
    if (fence.test(line)) return real ? end : 0
    real ??= startsHeader(line)
    if (real === false) return 0
  }
  return 0
}

/** The headings that divide the note. One inside a quote or a list does not. */
export function noteHeadings(state: EditorState, tree: Tree): PlacedHeading[] {
  const headings: PlacedHeading[] = []
  const start = propertiesEnd(state)
  tree.iterate({
    enter: (node) => {
      if (node.type.isTop) return undefined
      const level = HEADING.exec(node.name)?.[1]
      const text = level && node.from >= start ? headingText(state, node.node) : ''
      if (text) headings.push({ level: Number(level), text, from: node.from })
      return false
    }
  })
  return headings
}

/** What two spellings of one heading share: no case, no Markdown marks. Inside a
 *  word `_` is a letter like any other. */
const plain = (text: string): string =>
  text.normalize('NFC').toLowerCase().replace(/[*`~\\[\]]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '').replace(/\s+/g, ' ').trim()

export function findHeading<T extends Heading>(headings: T[], target: HeadingTarget): T | undefined {
  if (typeof target === 'number') return headings[target]
  const match = (form: (text: string) => string): T | undefined => {
    const wanted = form(target)
    return headings.find((heading) => form(heading.text) === wanted)
  }
  // The same spelling wins over one that differs only in its marks.
  return match((text) => text.normalize('NFC').toLowerCase().trim()) ?? match(plain)
}

const sameOutline = (a: Outline, b: Outline): boolean =>
  a.current === b.current && a.headings.length === b.headings.length &&
  a.headings.every((heading, i) => heading.level === b.headings[i].level && heading.text === b.headings[i].text)

/** How long a change may wait before the list follows it. */
const DELAY_MS = 100
/** The longest the parser may hold up typing at a time. */
const SLICE_MS = 10

/**
 * CodeMirror stops parsing a little past the visible text. This carries on to
 * the end of the note in short slices, then reports the headings. It reports
 * nothing until the list is complete, so a list never shrinks and grows again.
 */
export function noteOutline(onOutline: (outline: Outline) => void, onMissing: (heading: string) => void) {
  return ViewPlugin.fromClass(
    class {
      headings: PlacedHeading[] = []
      stale = true
      reported: Outline | null = null
      target: HeadingTarget | null = null
      timer: ReturnType<typeof setTimeout> | null = null

      constructor(readonly view: EditorView) {
        this.schedule(0)
      }

      update(u: ViewUpdate): void {
        const parsed = u.docChanged || syntaxTree(u.startState) !== syntaxTree(u.state)
        if (parsed) this.stale = true
        // Until the next parse, the list on screen still leads to the right lines.
        if (u.docChanged) this.headings = this.headings.map((h) => ({ ...h, from: u.changes.mapPos(h.from, 1) }))
        // The reader has moved on, so a late jump would only get in the way.
        if (u.docChanged || u.selectionSet) this.target = null
        if (parsed || u.selectionSet) this.schedule(DELAY_MS)
      }

      destroy(): void {
        if (this.timer !== null) clearTimeout(this.timer)
      }

      goTo(target: HeadingTarget): void {
        // A row the reader sees. It must not wait, or the numbers could change.
        if (typeof target === 'number' && this.headings[target]) return this.show(this.headings[target])
        this.target = target
        if (this.timer !== null) clearTimeout(this.timer)
        this.timer = null
        this.schedule(0)
      }

      schedule(delay: number): void {
        this.timer ??= setTimeout(() => {
          this.timer = null
          this.run()
        }, delay)
      }

      run(): void {
        const { view } = this
        if (this.stale) {
          const tree = ensureSyntaxTree(view.state, view.state.doc.length, SLICE_MS)
          if (!tree) return this.schedule(0)
          // The rest of the editor only sees the finished tree after an update.
          if (tree !== syntaxTree(view.state)) view.dispatch({})
          this.headings = noteHeadings(view.state, tree)
          this.stale = false
        }
        this.report()
        const { target } = this
        if (target === null) return
        this.target = null
        const heading = findHeading(this.headings, target)
        if (heading) this.show(heading)
        else if (typeof target === 'string') onMissing(target)
      }

      show({ from }: PlacedHeading): void {
        this.view.dispatch({
          selection: { anchor: from },
          effects: EditorView.scrollIntoView(from, { y: 'start' })
        })
        this.view.focus()
      }

      report(): void {
        const { head } = this.view.state.selection.main
        const outline: Outline = {
          headings: this.headings.map(({ level, text }) => ({ level, text })),
          current: this.headings.filter((heading) => heading.from <= head).length - 1
        }
        if (this.reported && sameOutline(this.reported, outline)) return
        this.reported = outline
        onOutline(outline)
      }
    }
  )
}
