import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState, type EditorStateConfig } from '@codemirror/state'

/**
 * For tests: a state whose syntax tree is complete, however busy the machine is.
 * A new state stops parsing after 20 ms and keeps the tree it had by then.
 * `ensureSyntaxTree` finishes the work, but only the next state shows the result.
 */
export function parsedState(config: EditorStateConfig): EditorState {
  const state = EditorState.create(config)
  ensureSyntaxTree(state, state.doc.length, Infinity)
  return state.update({}).state
}
