import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, type EditorState, type Extension, type Range, type Transaction } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { standsAlone } from '@shared/markdown/codeBlocks'
import { listBlockText, readNoteList, type NoteList } from '@shared/noteList'
import type { NoteQuery } from '@shared/properties'
import { askIndex, listHtml, listQuery, type ListAnswer } from '../noteList'
import { propertiesEnd } from './headings'
import { listDepth } from './lists'
import { markPassage, passageChanged, passageIn } from './passage'
import { closedBlocks, CONTAINERS, keepUnparsed, tableFrame, touches } from './tables'

/**
 * `list` code blocks in Live and Reading: a table of the notes that match, which
 * follows the index. New answers reach the editor as effects, so they never
 * change the text, the cursor, undo or the unsaved mark.
 */

export interface NoteListActions {
  /** The note that holds the lists. Links in their conditions are read from it. */
  path: string
  /** Live: the cursor can go into a list, which then shows its text. */
  live: boolean
  openNote: (path: string) => void
}

interface ListBlock {
  from: number
  to: number
  list: NoteList
  /** The exact text of its lines. */
  text: string
  /** The question it asks, as JSON. Blocks that ask the same share one answer. */
  key: string | null
  /** How many lists it is inside, as a width. */
  indent: number
}

type Answers = ReadonlyMap<string, ListAnswer>
const setAnswers = StateEffect.define<Answers>()
/** The answers by question. The same field serves Live and Reading, so a list
 *  stays on screen when the view changes. */
const answersField = StateField.define<Answers>({
  create: () => new Map(),
  update: (value, tr) => tr.effects.find((effect) => effect.is(setAnswers))?.value as Answers | undefined ?? value
})

/** Wait this long before asking again, as many notes can change at once. */
const PAUSE = 150

class ListWidget extends WidgetType {
  constructor(
    readonly block: ListBlock, readonly answer: ListAnswer, readonly actions: NoteListActions, readonly passage: boolean
  ) {
    super()
  }
  eq(other: ListWidget): boolean {
    return other.block.text === this.block.text && other.block.indent === this.block.indent &&
      other.answer === this.answer && other.actions === this.actions && other.passage === this.passage
  }
  get estimatedHeight(): number {
    return Array.isArray(this.answer) ? Math.min(this.answer.length + 1, 501) * 36 + 16 : 50
  }
  toDOM(view: EditorView): HTMLElement {
    const { live, openNote } = this.actions
    const template = document.createElement('template')
    template.innerHTML = listHtml(this.block.list, this.answer)
    const frame = tableFrame(template.content, { live, openLink: openNote }, () => {})
    frame.classList.add('cm-note-list')
    markPassage(frame, this.passage)
    if (this.block.indent) frame.style.setProperty('--list-indent', String(this.block.indent))
    if (live) {
      frame.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return
        e.preventDefault()
        if ((e.target as Element).closest('a')) return
        // The rows are not in the text, so go to the first line that makes them.
        const { state } = view
        const head = state.doc.lineAt(state.doc.lineAt(view.posAtDOM(frame)).to + 1).to
        view.dispatch({ selection: { anchor: e.shiftKey ? state.selection.main.anchor : head, head } })
        view.focus()
      })
    }
    return frame
  }
}

function findLists(state: EditorState, path: string): ListBlock[] {
  const blocks: ListBlock[] = []
  const start = propertiesEnd(state)
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'FencedCode' && node.from >= start) {
        const inside = listBlockText(node.node, (from, to) => state.sliceDoc(from, to))
        const from = state.doc.lineAt(node.from).from
        const to = state.doc.lineAt(node.to).to
        if (inside && standsAlone(state.sliceDoc(from, node.from))) {
          const list = readNoteList(inside.text)
          const query = listQuery(list, path)
          blocks.push({
            from, to, list, text: state.sliceDoc(from, to), key: query && JSON.stringify(query), indent: listDepth(node.node)
          })
        }
      }
      return CONTAINERS.has(node.name)
    }
  })
  return blocks
}

export function noteLists(actions: NoteListActions): Extension {
  interface Lists { blocks: ListBlock[]; decorations: DecorationSet }

  const isOpen = (state: EditorState, { from, to }: ListBlock): boolean => actions.live && touches(state, from, to)
  const make = (state: EditorState, blocks: ListBlock[]): Lists => {
    const answers = state.field(answersField)
    const out: Range<Decoration>[] = []
    for (const block of blocks) {
      if (isOpen(state, block)) continue
      const answer = (block.key && answers.get(block.key)) || 'waiting'
      const widget = new ListWidget(block, answer, actions, !!passageIn(state, block))
      out.push(Decoration.replace({ widget, block: true }).range(block.from, block.to))
    }
    return { blocks, decorations: Decoration.set(out) }
  }
  const field = StateField.define<Lists>({
    create: (state) => make(state, findLists(state, actions.path)),
    update(value: Lists, tr: Transaction): Lists {
      if (tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
        return make(tr.state, keepUnparsed(tr.state, findLists(tr.state, actions.path), value.blocks, tr.changes))
      }
      // Coming from Code, the state before has no answers.
      return tr.selection || passageChanged(tr) || tr.state.field(answersField) !== tr.startState.field(answersField, false)
        ? make(tr.state, value.blocks) : value
    },
    provide: (f) => EditorView.decorations.from(f, (value) => value.decorations)
  })

  /** Asks the index. One round at a time covers every list in the note. */
  const asker = ViewPlugin.fromClass(class {
    private busy = false
    private stale = true
    private closed = false
    private readonly unsubscribe: (() => void)[]

    constructor(private readonly view: EditorView) {
      const changed = (): void => {
        this.stale = true
        void this.ask()
      }
      this.unsubscribe = [window.nodebook.onIndexChanged(changed), window.nodebook.onVaultChanged(changed)]
      void this.ask()
    }
    update(): void {
      if (!this.busy && this.missing().length) void this.ask()
    }
    destroy(): void {
      this.closed = true
      for (const stop of this.unsubscribe) stop()
    }
    /** Questions with no answer yet. A list being typed asks when the cursor leaves it. */
    private missing(): string[] {
      const { state } = this.view
      const answers = state.field(answersField)
      return state.field(field).blocks.flatMap((block) =>
        block.key && !answers.has(block.key) && !isOpen(state, block) ? [block.key] : [])
    }
    private async ask(): Promise<void> {
      if (this.busy) return
      this.busy = true
      await Promise.resolve() // An editor update is still running.
      while (!this.closed) {
        const before = this.view.state.field(answersField)
        const used = new Set(this.view.state.field(field).blocks.map(({ key }) => key))
        const kept = [...before.keys()].filter((key) => used.has(key))
        // An answer nobody shows now would be out of date when its list returns.
        const drop = this.stale && kept.length < before.size
        const keys = [...new Set([...this.missing(), ...(this.stale ? kept : [])])]
        this.stale = false
        if (!keys.length && !drop) break
        const found = await Promise.all(keys.map(async (key) => [key, await askIndex(JSON.parse(key) as NoteQuery)] as const))
        if (this.closed) break
        const changed = found.filter(([key, answer]) => JSON.stringify(answer) !== JSON.stringify(before.get(key)))
        if (changed.length || drop) {
          this.view.dispatch({
            effects: setAnswers.of(new Map([...[...before].filter(([key]) => used.has(key)), ...changed]))
          })
        }
        if (this.stale) await new Promise((done) => setTimeout(done, PAUSE))
      }
      this.busy = false
    }
  })

  return [
    answersField, field, asker,
    closedBlocks.of((state) => state.field(field).blocks)
  ]
}
