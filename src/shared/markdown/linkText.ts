import type { targetResolver } from './resolveTarget'

/** How a link can name a note. */

export const segments = (path: string): string[] => path.replace(/\.md$/i, '').split(/[/\\]/).filter(Boolean)

/** Texts that could name `path`, shortest first from `used` folders deep. A
 *  note at the vault root has no folder to tell it apart from a namesake. The
 *  resolver also accepts the vault's own folder name, so that comes last. */
export function spellings(path: string, root: string, used = 1): string[] {
  const parts = segments(path)
  const depth = parts.length - segments(root).length
  const from = Math.min(used, depth)
  const depths = Array.from({ length: depth }, (_, i) => i + 1)
  return [...depths.slice(from - 1), ...depths.slice(0, from - 1), depth + 1].map((n) => parts.slice(-n).join('/'))
}

export const linkable = (text: string): boolean => !/[[\]|#]/.test(text) && text === text.trim()

/** The shortest link text that leads from `file` to the note at `path`. */
export function linkText(
  path: string, file: string, root: string, resolve: ReturnType<typeof targetResolver>
): string | undefined {
  return spellings(path, root).find((text) => linkable(text) && resolve(text, file).id === path)
}
