import type { OutlineNote } from '@shared/types'

/** A note of a suggested outline, with its place and its tick. */
export interface OutlineEntry {
  note: OutlineNote
  /** The entry it sits under. */
  parent: OutlineEntry | null
  /** 1 at the top. */
  level: number
  ticked: boolean
}

/** What the reader ticked or cleared, by note. Other notes keep the tick they came with. */
export type OutlineTicks = ReadonlyMap<string, boolean>

/** Whether a note can go under this one. */
const hasPlace = (parent: OutlineEntry | null): boolean => !parent || !!parent.note.known || parent.ticked

/** Every note of the tree, from top to bottom. A note is ticked only when it has
 *  a place. One listed later under a cleared note starts cleared as well. */
export function outlineEntries(notes: OutlineNote[], ticks: OutlineTicks): OutlineEntry[] {
  const entries: OutlineEntry[] = []
  const walk = (siblings: OutlineNote[], parent: OutlineEntry | null, level: number, cleared: boolean): void => {
    for (const note of siblings) {
      const chosen = ticks.get(note.path)
      const ticked = !note.known && (chosen ?? (note.ticked && !cleared)) && hasPlace(parent)
      const entry = { note, parent, level, ticked }
      entries.push(entry)
      walk(note.children, entry, level + 1, chosen === undefined ? cleared : !chosen)
    }
  }
  walk(notes, null, 1, false)
  return entries
}

/** The notes above an entry, nearest first. */
export function above(entry: OutlineEntry): OutlineEntry[] {
  return entry.parent ? [entry.parent, ...above(entry.parent)] : []
}

/** Tick a note and what it needs above it, or clear a note and all under it. */
export function toggleTick(entries: OutlineEntry[], entry: OutlineEntry): OutlineTicks {
  // Write down every tick as it shows now, so ticking a note again
  // does not bring back the notes that were cleared with it.
  const ticks = new Map(entries.filter(({ note }) => !note.known).map(({ note, ticked }) => [note.path, ticked]))
  if (entry.ticked) {
    // A note the outline has gives a place to notes under it, so clear each one.
    for (const each of entries) {
      if (each === entry || above(each).includes(entry)) ticks.set(each.note.path, false)
    }
    return ticks
  }
  for (const each of [entry, ...above(entry)]) {
    if (each.note.known) break
    ticks.set(each.note.path, true)
  }
  return ticks
}

/** The ticked notes, as saving wants them. */
export function tickedNotes(entries: OutlineEntry[]): { path: string; parent: string | null }[] {
  return entries.filter(({ ticked }) => ticked)
    .map(({ note, parent }) => ({ path: note.path, parent: parent?.note.path ?? null }))
}

/** One line of the tree on screen. */
export type OutlineRow = { key: string; level: number } & (
  | {
      kind: 'note'
      entry: OutlineEntry
      /** Left out when nothing is under the note. */
      open?: boolean
      /** Ticked notes a closed branch hides. */
      hidden: number
    }
  /** Notes not listed yet, under a note or, with `''`, at the top. */
  | { kind: 'more'; under: string; count: number }
)

export const moreKey = (under: string): string => `more:${under}`

/** The lines to show. `opened` holds the branches the reader opened or closed.
 *  Until then, a branch is open when the outline has its note, or when it is the only one. */
export function outlineRows(
  notes: OutlineNote[], more: number, entries: OutlineEntry[], opened: ReadonlyMap<string, boolean>
): OutlineRow[] {
  const rows: OutlineRow[] = []
  const at = new Map(entries.map((entry) => [entry.note.path, entry]))
  const tickedIn = (siblings: OutlineNote[]): number =>
    siblings.reduce((sum, { path, children }) => sum + Number(at.get(path)!.ticked) + tickedIn(children), 0)
  const walk = (siblings: OutlineNote[], under: string, more: number, level: number): void => {
    for (const { path, known, children, more } of siblings) {
      const branch = children.length > 0 || more > 0
      // Without a listed note, opening the branch has to fetch some first.
      const open = opened.get(path) ?? (children.length > 0 && (!!known || (level === 1 && notes.length === 1)))
      rows.push({
        kind: 'note', key: path, level, entry: at.get(path)!,
        ...(branch ? { open } : {}), hidden: open ? 0 : tickedIn(children)
      })
      if (branch && open) walk(children, path, more, level + 1)
    }
    if (more > 0) rows.push({ kind: 'more', key: moreKey(under), under, level, count: more })
  }
  walk(notes, '', more, 1)
  return rows
}
