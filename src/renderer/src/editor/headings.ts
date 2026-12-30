import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import type { Tree } from '@lezer/common'
import {
  findHeading, listHeadings, propertiesEnd as endOfProperties, type Heading, type HeadingTarget, type PlacedHeading
} from '@shared/markdown/headings'

/**
 * The note's headings, read from the editor's own syntax tree. React gets the
 * list and the heading at the cursor, and can only ask to go to one.
 */

export interface Outline {
  headings: Heading[]
  /** The heading the cursor is under, or -1 above the first one. */
  current: number
}

export const propertiesEnd = (state: EditorState): number => endOfProperties(state.doc.iterLines())

export const noteHeadings = (state: EditorState, tree: Tree): PlacedHeading[] =>
  listHeadings((from, to) => state.sliceDoc(from, to), tree, propertiesEnd(state))

const sameOutline = (a: Outline, b: Outline): boolean =>
  a.current === b.current && a.headings.length === b.headings.length &&
  a.headings.every((heading, i) => heading.level === b.headings[i].level && heading.source === b.headings[i].source)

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
          headings: this.headings.map(({ level, text, source }) => ({ level, text, source })),
          current: this.headings.filter((heading) => heading.from <= head).length - 1
        }
        if (this.reported && sameOutline(this.reported, outline)) return
        this.reported = outline
        onOutline(outline)
      }
    }
  )
}
