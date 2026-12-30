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
  /** The entry a map covers, when Back to the map went to an earlier one. */
  covered?: number
  /** Every note opened, latest first. Unlike `entries`, going back and on elsewhere forgets nothing. */
  recent: string[]
}

export const NO_HISTORY: NoteHistory = { entries: [], index: -1, recent: [] }

/** A note came on screen. The one already current adds nothing. */
export function visitNote(history: NoteHistory, path: string): NoteHistory {
  const recent = [path, ...history.recent.filter((other) => other !== path)]
  const { entries, index } = history
  if (entries[index]?.path === path) return { entries, index, recent }
  return { entries: [...entries.slice(0, index + 1), { path }], index: index + 1, recent }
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

/** Back to the map: the position is again the one the map was opened from. */
export function coverNote(history: NoteHistory, index: number): NoteHistory {
  return { ...history, index, covered: history.index }
}

/** A closing map uncovers `path`. Back to the map may have left it ahead, and
 *  going there keeps the notes between, which a visit would drop. */
export function uncoverNote({ covered, ...history }: NoteHistory, path: string): NoteHistory {
  return covered !== undefined && history.entries[covered]?.path === path ? { ...history, index: covered } : history
}

/** Back or Forward to an entry. */
export function goToEntry({ entries, recent }: NoteHistory, index: number): NoteHistory {
  return { entries, index, recent }
}

/** Follow a renamed note, or every note in a renamed folder. The new name was
 *  free, so an entry that already has it is a deleted note. It keeps its position
 *  but leads nowhere, because `index` and the way back to a map count entries. */
export function renameInHistory(history: NoteHistory, from: string, to: string): NoteHistory {
  const slashes = (path: string): string => path.replace(/\\/g, '/')
  const inside = (path: string, folder: string): boolean => `${slashes(path)}/`.startsWith(`${slashes(folder)}/`)
  const renamed = (path: string): string =>
    inside(path, from) ? to + path.slice(from.length) : inside(path, to) ? '' : path
  return {
    ...history,
    entries: history.entries.map((entry) => ({ ...entry, path: renamed(entry.path) })),
    recent: history.recent.map(renamed).filter(Boolean)
  }
}
