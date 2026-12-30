import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import type { NoteAlias } from '@shared/markdown/resolveTarget'

/**
 * `[[` autocomplete. Sourced from a callback so the option list can change
 * without rebuilding the editor — today it's the in-memory vault file list;
 * in step 4 the same callback reads from the SQLite index instead.
 *
 * An alias is offered beside the names, with the note it leads to. It is left
 * out when a note has that very name, because the link would go to that note.
 */
export function wikilinkComplete(getNames: () => string[], getAliases: () => NoteAlias[] = () => []) {
  return (context: CompletionContext): CompletionResult | null => {
    // Match the most recent open `[[` up to the cursor. The capture excludes
    // `[` as well as `]` so a line with an earlier `[[...]]` (or literal `[[`)
    // anchors to the LAST `[[` rather than greedily swallowing the whole tail.
    // Fires as soon as `[[` is typed — showing the note list immediately feels best.
    const before = context.matchBefore(/\[\[([^[\]\n]*)$/)
    if (!before) return null

    const from = before.from + 2 // start of the typed name, after `[[`
    const names = getNames()
    const options: Completion[] = names.map((name) => ({
      label: name,
      type: 'class',
      apply: `${name}]]` // close the link on accept
    }))
    const taken = new Set(names)
    const owners = new Map<string, string[]>()
    for (const { alias, path } of getAliases()) {
      if (taken.has(alias)) continue
      const note = path.split(/[\\/]/).pop()!.replace(/\.md$/i, '')
      owners.set(alias, [...(owners.get(alias) ?? []), note])
    }
    for (const [alias, notes] of owners) {
      options.push({ label: alias, detail: notes.join(', '), type: 'class', apply: `${alias}]]` })
    }

    return {
      from,
      options,
      validFor: /^[^[\]\n]*$/
    }
  }
}
