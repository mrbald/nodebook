import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view'
import { standsAlone } from '@shared/markdown/codeBlocks'
import { findMapBlocks, mapBlock, readNoteMap, type MapSource } from '@shared/noteMap'
import { mapCardHtml, type ResolveLink } from '../noteMap'
import { propertiesEnd } from './headings'
import { listDepth } from './lists'
import { markPassage, passageChanged, passageIn } from './passage'
import { closedBlocks, CONTAINERS, keepUnparsed, touches } from './tables'

/** `map` code blocks in Live and Reading: a card that says what the map holds and opens it. */

/** Opens the map of a block, given which block it is and the text inside it. */
export type OpenMap = (source: MapSource, text: string) => void

export interface NoteMapActions {
  /** Live: the cursor can go into a map, which then shows its text. */
  live: boolean
  open: OpenMap
  resolve: ResolveLink
}

/** The notes changed, so a name can have come or gone. */
export const refreshMaps = StateEffect.define<null>()

interface Block {
  from: number
  to: number
  /** The text inside, as the reader of the format wants it. */
  text: string
  indent: number
  html: string
}

class MapWidget extends WidgetType {
  constructor(readonly block: Block, readonly actions: NoteMapActions, readonly passage: boolean) {
    super()
  }
  eq(other: MapWidget): boolean {
    return other.block.html === this.block.html && other.block.text === this.block.text &&
      other.block.indent === this.block.indent && other.actions === this.actions &&
      other.passage === this.passage
  }
  get estimatedHeight(): number {
    return 110
  }
  toDOM(view: EditorView): HTMLElement {
    const { live, open } = this.actions
    const frame = document.createElement('div')
    frame.className = 'cm-note-map'
    if (this.block.indent) frame.style.setProperty('--list-indent', String(this.block.indent))
    const card = document.createElement('div')
    card.innerHTML = this.block.html
    markPassage(card, this.passage)
    frame.append(card)
    const button = card.querySelector('button')
    // In Live, Tab leaves the note, as it does from a table.
    if (button && live) button.tabIndex = -1
    button?.addEventListener('click', () => {
      // The whole note, as a later update will read it, however far the editor has parsed.
      const { doc } = view.state
      const note = doc.toString()
      const found = findMapBlocks(note)
      const line = doc.lineAt(view.posAtDOM(frame)).number
      const at = found.findIndex((block) => doc.lineAt(block.from).number === line)
      if (at >= 0) open({ note, at }, found[at].inside.text)
    })
    if (live) {
      frame.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return
        e.preventDefault()
        if ((e.target as Element).closest('button')) return
        const { state } = view
        const head = state.doc.lineAt(state.doc.lineAt(view.posAtDOM(frame)).to + 1).to
        view.dispatch({ selection: { anchor: e.shiftKey ? state.selection.main.anchor : head, head } })
        view.focus()
      })
    }
    return frame
  }
}

/** The same blocks as `findMapBlocks`, from the tree the editor already has. */
function blocksIn(state: EditorState): Omit<Block, 'html'>[] {
  const blocks: Omit<Block, 'html'>[] = []
  const start = propertiesEnd(state)
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'FencedCode' && node.from >= start) {
        const inside = mapBlock(node.node, (from, to) => state.sliceDoc(from, to))
        const from = state.doc.lineAt(node.from).from
        if (inside && standsAlone(state.sliceDoc(from, node.from))) {
          blocks.push({ from, to: state.doc.lineAt(node.to).to, text: inside.text, indent: listDepth(node.node) })
        }
      }
      return CONTAINERS.has(node.name)
    }
  })
  return blocks
}

export function noteMaps(actions: NoteMapActions): Extension {
  interface Maps { blocks: Block[]; decorations: DecorationSet }

  const make = (state: EditorState, blocks: Block[]): Maps => ({
    blocks,
    decorations: Decoration.set(blocks.flatMap((block): Range<Decoration>[] =>
      actions.live && touches(state, block.from, block.to) ? []
        : [Decoration.replace({ widget: new MapWidget(block, actions, !!passageIn(state, block)), block: true }).range(block.from, block.to)]))
  })
  const draw = (text: string): string => mapCardHtml(readNoteMap(text), actions.resolve)
  /** A block whose text is as before keeps its card, so typing elsewhere reads no map. */
  const find = (state: EditorState, before: Block[]): Block[] => blocksIn(state).map((block) => ({
    ...block, html: before.find(({ text }) => text === block.text)?.html ?? draw(block.text)
  }))
  const field = StateField.define<Maps>({
    create: (state) => make(state, find(state, [])),
    update(value, tr) {
      if (tr.effects.some((effect) => effect.is(refreshMaps))) {
        return make(tr.state, find(tr.state, []))
      }
      if (tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
        return make(tr.state, keepUnparsed(tr.state, find(tr.state, value.blocks), value.blocks, tr.changes))
      }
      return tr.selection || passageChanged(tr) ? make(tr.state, value.blocks) : value
    },
    provide: (f) => EditorView.decorations.from(f, (value) => value.decorations)
  })

  return [field, closedBlocks.of((state) => state.field(field).blocks)]
}
