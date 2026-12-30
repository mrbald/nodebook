import type { NotePlace } from './editor/notePlace'

export interface HistoryEntry {
  path: string
  /** Where the reader was when they left; absent until then. */
  place?: NotePlace
}

/** The notes shown in this window, in order. `index` is -1 before the first one. */
export interface NoteHistory {
  entries: HistoryEntry[]
  index: number
  /** Every note opened, latest first. Unlike `entries`, going back and on elsewhere forgets nothing. */
  recent: string[]
}

export const NO_HISTORY: NoteHistory = { entries: [], index: -1, recent: [] }

/** A note came on screen. The one already current adds nothing. */
export function visitNote(history: NoteHistory, path: string): NoteHistory {
  const recent = [path, ...history.recent.filter((other) => other !== path)]
  if (history.entries[history.index]?.path === path) return { ...history, recent }
  const entries = [...history.entries.slice(0, history.index + 1), { path }]
  return { entries, index: entries.length - 1, recent }
}

export function keepPlace(history: NoteHistory, path: string, place?: NotePlace): NoteHistory {
  if (history.entries[history.index]?.path !== path) return history
  return { ...history, entries: history.entries.map((entry, i) => i === history.index ? { path, place } : entry) }
}

/**
 * The entry Back (-1) or Forward (1) leads to, or null at the end. Missing notes
 * are skipped. `shown` is the note on screen, or null when a map, Settings or
 * Help covers it; Back then leads to the covered note itself.
 */
export function findStep(
  { entries, index }: NoteHistory, direction: -1 | 1, shown: string | null, exists: (path: string) => boolean
): number | null {
  for (let i = direction < 0 ? index : index + 1; i >= 0 && i < entries.length; i += direction) {
    if (entries[i].path !== shown && exists(entries[i].path)) return i
  }
  return null
}

/** A closing map uncovers `path`. Back to the map may have left it ahead, and
 *  going there keeps the notes between, which a visit would drop. */
export function uncoverNote(history: NoteHistory, path: string): NoteHistory {
  if (history.entries[history.index]?.path === path) return history
  const ahead = history.entries.findIndex((entry, i) => i > history.index && entry.path === path)
  return ahead < 0 ? history : { ...history, index: ahead }
}

/** Follow a renamed note, or every note in a renamed folder. The new name was
 *  free, so an entry that already has it is a deleted note, and goes. */
export function renameInHistory(history: NoteHistory, from: string, to: string): NoteHistory {
  const slashes = (path: string): string => path.replace(/\\/g, '/')
  const inside = (path: string, folder: string): boolean => `${slashes(path)}/`.startsWith(`${slashes(folder)}/`)
  const kept = (path: string): boolean => inside(path, from) || !inside(path, to)
  const renamed = (path: string): string => inside(path, from) ? to + path.slice(from.length) : path
  return {
    entries: history.entries.filter(({ path }) => kept(path)).map((entry) => ({ ...entry, path: renamed(entry.path) })),
    index: history.entries.slice(0, history.index + 1).filter(({ path }) => kept(path)).length - 1,
    recent: history.recent.filter(kept).map(renamed)
  }
}
