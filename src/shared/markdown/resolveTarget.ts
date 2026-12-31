/** The folder a path sits in ('' at the root), separator-normalised. */
function folderOf(path: string): string {
  const norm = path.replace(/\\/g, '/')
  const i = norm.lastIndexOf('/')
  return i < 0 ? '' : norm.slice(0, i)
}

/** Another name a note answers to, from `aliases` in its YAML header. */
export interface NoteAlias {
  alias: string
  path: string
}

/** Link text and names compare without a leading `./` or a `.md` ending. */
function targetKey(name: string): string {
  return name
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .replace(/\.md$/i, '')
}

/** Where a link target landed: a real note's path, or `ghost:<target>`. */
export interface ResolvedTarget {
  id: string
  /** The normalised target text, for counting ambiguous *targets* not edges. */
  key: string
  ambiguous: boolean
  /** Several notes claim this alias, so nothing says which one was meant. */
  sharedAlias?: true
}

/**
 * Resolve a link target to a real note by name OR by path suffix (so
 * `[[projects/Roadmap]]` finds `projects/Roadmap.md`), matching the editor's
 * link resolver. Exactly one file with that name wins outright; several prefer
 * one in the linking note's own folder, else the lexicographically smallest
 * path — and either way the target is reported as ambiguous, because the link
 * really could have meant either note; none is a ghost. Matching is
 * case-sensitive, so a target that differs only in case is a ghost.
 *
 * A target with a folder in it prefers the note in the fewest folders, before the
 * smallest path. That is the note with exactly this path, so a copy of its folder
 * deeper in the vault does not take over its links. A bare name says nothing about
 * folders, and Nodebook has written bare names that count on the smallest path.
 *
 * `aliases` are tried only when no file has the name, so a real note always
 * wins. An alias several notes claim is ambiguous in the same way as a shared
 * file name. Aliases of files outside `paths` are ignored.
 */
export function targetResolver(
  paths: string[],
  aliases: readonly NoteAlias[] = []
): (object: string, from: string) => ResolvedTarget {
  // Every suffix keeps *all* of its files, because a name is not an identity:
  // several files can answer to it.
  const suffixToPaths = new Map<string, string[]>()
  for (const path of paths) {
    const segs = path
      .replace(/\.md$/i, '')
      .split(/[/\\]/)
      .filter(Boolean)
    for (let i = segs.length - 1; i >= 0; i--) {
      const key = segs.slice(i).join('/')
      const list = suffixToPaths.get(key)
      if (list) list.push(path)
      else suffixToPaths.set(key, [path])
    }
  }
  const depth = (path: string): number => path.split(/[/\\]/).length
  for (const [key, list] of suffixToPaths) {
    list.sort()
    if (key.includes('/')) list.sort((a, b) => depth(a) - depth(b))
  }

  const aliasToPaths = new Map<string, string[]>()
  const known = new Set(aliases.length ? paths : [])
  for (const { alias, path } of aliases) {
    if (!known.has(path)) continue
    const key = targetKey(alias)
    const list = aliasToPaths.get(key)
    if (!list) aliasToPaths.set(key, [path])
    else if (!list.includes(path)) list.push(path)
  }
  for (const list of aliasToPaths.values()) list.sort()

  // The first file of each folder, for a name many folders use.
  const byFolder = new Map<string[], Map<string, string>>()
  const inFolder = (cands: string[], folder: string): string | undefined => {
    let first = byFolder.get(cands)
    if (!first) {
      first = new Map()
      for (const path of cands) if (!first.has(folderOf(path))) first.set(folderOf(path), path)
      byFolder.set(cands, first)
    }
    return first.get(folder)
  }

  return (object: string, from: string): ResolvedTarget => {
    const key = targetKey(object)
    const named = suffixToPaths.get(key)
    const cands = named ?? aliasToPaths.get(key)
    if (!cands || cands.length === 0) return { id: `ghost:${object}`, key, ambiguous: false }
    if (cands.length === 1) return { id: cands[0], key, ambiguous: false }
    return { id: inFolder(cands, folderOf(from)) ?? cands[0], key, ambiguous: true, ...(named ? {} : { sharedAlias: true }) }
  }
}
