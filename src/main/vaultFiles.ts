import { lstatSync, mkdirSync, promises as fs, readdirSync, renameSync, writeFileSync } from 'fs'
import { basename, dirname, join, resolve } from 'path'
import { setImmediate as yieldToLoop } from 'timers/promises'
import type { NoteAlias } from '../shared/markdown/resolveTarget'
import { headerAliases } from './harvest'
import { occupied, reallyWithinRoot, validName } from './paths'
import { renamePlanner, type LinkEdit } from './renameLinks'
import { MD_EXT, scanVault } from './vaultListing'

/**
 * Making and moving a vault's files, and planning the link changes a rename
 * needs. Other programs write to the vault too. So nothing here replaces a
 * file, and plans come from disk rather than from the index, which can be a
 * moment behind.
 */

/** Run `make`, which fails if something already has the name. */
function unlessTaken(make: () => void): boolean {
  try {
    make()
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw err
  }
}

/** Write a new file, unless something already has the name. */
export function writeNew(path: string, content: string): boolean {
  return unlessTaken(() => writeFileSync(path, content, { flag: 'wx', flush: true }))
}

/** Create a note, with any folders it needs. Null for a bad name or place, or
 *  a name already taken. */
export function createNote(root: string, dir: string, name: string): { path: string; content: string } | null {
  const valid = validName(name)
  if (!valid || !reallyWithinRoot(root, dir)) return null
  const fileName = MD_EXT.test(valid) ? valid : `${valid}.md`
  const path = join(dir, fileName)
  const content = `# ${fileName.replace(MD_EXT, '')}\n\n`
  mkdirSync(dir, { recursive: true })
  return writeNew(path, content) ? { path, content } : null
}

export function createFolder(root: string, dir: string, name: string): string | null {
  const valid = validName(name)
  if (!valid || !reallyWithinRoot(root, dir)) return null
  const path = join(dir, valid)
  return unlessTaken(() => mkdirSync(path)) ? path : null
}

/** Is something else already called `to`? macOS and Windows find `Ada.md` under
 *  `ada.md` too, and a rename between the two is free to happen. */
export function taken(from: string, to: string): boolean {
  if (!occupied(to)) return false
  const [name, before] = [basename(to), basename(from)]
  // On Windows, a path from the window can use either kind of slash.
  if (dirname(resolve(from)) !== dirname(resolve(to)) || name === before || name.toLowerCase() !== before.toLowerCase()) return true
  // Where both spellings can exist, the folder lists the other file by its exact name.
  if (readdirSync(dirname(to)).includes(name)) return true
  const [a, b] = [lstatSync(from), lstatSync(to)]
  return a.ino !== b.ino || a.dev !== b.dev
}

/** Move a file or folder, unless the new name is taken. A plain rename would
 *  replace that file. Synchronous, so nothing waits between check and move. */
export function moveUnlessTaken(from: string, to: string): boolean {
  if (taken(from, to)) return false
  renameSync(from, to)
  return true
}

/** Absolute paths of every markdown file under `dir` (recursively, skip dotdirs). */
export async function markdownUnder(dir: string): Promise<string[]> {
  return (await scanVault(dir)).files.map((file) => file.path)
}

/** The notes a path stands for: itself, or everything under a folder. */
export async function notesAt(path: string): Promise<string[]> {
  return (await fs.stat(path)).isDirectory() ? markdownUnder(path) : [path]
}

export interface LinkPlan {
  edits: LinkEdit[]
  broken: number
  /** Notes that may hold links but could not be read, by their new path. */
  unread: string[]
}

export async function planLinks(root: string, oldPath: string, newPath: string): Promise<LinkPlan> {
  const moves = new Map((await notesAt(oldPath)).map((path) => [path, newPath + path.slice(oldPath.length)]))
  const paths = await markdownUnder(root)
  const contents = new Map<string, string>()
  const aliases: NoteAlias[] = []
  const plan: LinkPlan = { edits: [], broken: 0, unread: [] }
  for (const path of paths) {
    try {
      const content = await fs.readFile(path, 'utf8')
      contents.set(path, content)
      for (const alias of headerAliases(content)) aliases.push({ alias, path })
    } catch (err) {
      console.error('[rename] Could not read', path, err)
      plan.unread.push(moves.get(path) ?? path)
    }
  }
  const planner = renamePlanner({ paths, moves, root, aliases })
  let seen = 0
  for (const [path, content] of contents) {
    if (++seen % 100 === 0) await yieldToLoop()
    const { edit, broken } = planner.edit(path, content)
    if (edit) plan.edits.push(edit)
    plan.broken += broken
  }
  return plan
}
