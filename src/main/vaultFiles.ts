import {
  closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, promises as fs, readdirSync, readFileSync, renameSync, rmSync, writeFileSync
} from 'fs'
import { basename, dirname, join, resolve } from 'path'
import { setImmediate as yieldToLoop } from 'timers/promises'
import { headerAliases } from './harvest'
import { occupied, reallyWithinRoot, validName } from './paths'
import { hasTwin, renameHeading, settledPlanner } from './renameHeading'
import { renamePlanner, type LinkEdit } from './renameLinks'
import type { HeadingRef } from '../shared/markdown/headings'
import type { NoteAlias } from '../shared/markdown/resolveTarget'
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

/** Write a new file, unless something already has the name. A write that fails
 *  part-way, as on a full disk, leaves nothing behind. If another program put
 *  its own file or text there meanwhile, that stays. */
export function writeNew(path: string, content: string): boolean {
  return unlessTaken(() => {
    const fd = openSync(path, 'wx')
    const { ino, dev } = fstatSync(fd, { bigint: true })
    let written = false
    try {
      writeFileSync(fd, content)
      fsyncSync(fd)
      written = true
    } finally {
      try {
        closeSync(fd)
      } finally {
        const there = written ? undefined : lstatSync(path, { bigint: true, throwIfNoEntry: false })
        if (there?.ino === ino && there.dev === dev && Buffer.from(content).indexOf(readFileSync(path)) === 0) rmSync(path)
      }
    }
  })
}

/** Create a note, with any folders it needs. Null for a bad name or place, or
 *  a name already taken. */
export function createNote(
  root: string, dir: string, name: string, text?: string
): { path: string; content: string } | null {
  const valid = validName(name)
  if (!valid || !reallyWithinRoot(root, dir)) return null
  const fileName = MD_EXT.test(valid) ? valid : `${valid}.md`
  const path = join(dir, fileName)
  const content = text ?? `# ${fileName.replace(MD_EXT, '')}\n\n`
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

export interface VaultText {
  /** Every markdown file, whether it could be read or not. */
  paths: string[]
  contents: Map<string, string>
  unread: string[]
}

/** The text of every markdown file on disk now. What a link opens depends on
 *  every name in the vault, so if one appeared or went meanwhile, read again. */
export async function readVault(root: string): Promise<VaultText> {
  for (let tries = 0; tries < 3; tries++) {
    const vault = await readFiles(await markdownUnder(root))
    const names = new Set(await markdownUnder(root))
    if (names.size === vault.paths.length && vault.paths.every((path) => names.has(path))) return vault
  }
  throw new Error('Files in the vault keep coming or going. Wait until that stops, then try again.')
}

async function readFiles(paths: string[]): Promise<VaultText> {
  const vault: VaultText = { paths, contents: new Map(), unread: [] }
  for (const path of vault.paths) {
    try {
      vault.contents.set(path, await fs.readFile(path, 'utf8'))
    } catch (err) {
      console.error('[vault] Could not read', path, err)
      vault.unread.push(path)
    }
  }
  return vault
}

const vaultAliases = ({ contents }: VaultText): NoteAlias[] =>
  [...contents].flatMap(([path, content]) => headerAliases(content).map((alias) => ({ alias, path })))

export interface LinkPlan {
  edits: LinkEdit[]
  broken: number
  /** Notes that may hold links but could not be read, by their new path. */
  unread: string[]
}

export async function planLinks(root: string, oldPath: string, newPath: string): Promise<LinkPlan> {
  const moves = new Map((await notesAt(oldPath)).map((path) => [path, newPath + path.slice(oldPath.length)]))
  const vault = await readVault(root)
  const { paths, contents, unread } = vault
  const plan: LinkPlan = { edits: [], broken: 0, unread: unread.map((path) => moves.get(path) ?? path) }
  const planner = renamePlanner({ paths, moves, root, aliases: vaultAliases(vault) })
  let seen = 0
  for (const [path, content] of contents) {
    if (++seen % 100 === 0) await yieldToLoop()
    const { edit, broken } = planner.edit(path, content)
    if (edit) plan.edits.push(edit)
    plan.broken += broken
  }
  return plan
}

export interface HeadingPlan extends LinkPlan {
  /** The note with the heading: its new words, and its own links to it. `edits`
   *  holds the other notes. */
  note: LinkEdit
  /** Links that will open another heading. */
  wrong: number
  /** Another heading has the same words. */
  twin: boolean
}

/** `text` is the note as the reader saw it. In another version the same words at
 *  the same place can be another heading. */
export async function planHeading(
  root: string, path: string, text: string, heading: HeadingRef, words: string
): Promise<HeadingPlan> {
  const vault = await readVault(root)
  const before = vault.contents.get(path)
  if (before === undefined) throw new Error('The note could not be read.')
  if (before !== text) throw new Error('The note changed. Try again.')
  const renamed = renameHeading(path, before, heading, words)
  const note: LinkEdit = { path, before, after: renamed.content, links: 0 }
  const plan: HeadingPlan = { note, edits: [], broken: 0, wrong: 0, twin: hasTwin(renamed), unread: vault.unread }
  const { planner, own } = settledPlanner({ path, renamed, paths: vault.paths, aliases: vaultAliases(vault) })
  let seen = 0
  for (const [file, content] of vault.contents) {
    if (++seen % 100 === 0) await yieldToLoop()
    const { edit, broken, wrong } = file === path ? own : planner.edit(file, content)
    if (edit && file === path) plan.note = { ...edit, before }
    else if (edit) plan.edits.push(edit)
    plan.broken += broken
    plan.wrong += wrong
  }
  return plan
}
