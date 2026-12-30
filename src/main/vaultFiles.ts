import { lstatSync, mkdirSync, promises as fs, readdirSync, renameSync } from 'fs'
import { basename, dirname, join, resolve } from 'path'
import { setImmediate as yieldToLoop } from 'timers/promises'
import { headerAliases } from './harvest'
import { occupied, reallyWithinRoot, validName } from './paths'
import { writeNew } from './diskWrite'
import { followHeadings, hasTwin, headingsOf, renameHeading, type ChangedHeadings } from './renameHeading'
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
  /** Notes whose bytes are not UTF-8 text. Saving one would damage it. */
  locked: Set<string>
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
  const vault: VaultText = { paths, contents: new Map(), locked: new Set(), unread: [] }
  for (const path of vault.paths) {
    try {
      const bytes = await fs.readFile(path)
      const text = bytes.toString('utf8')
      vault.contents.set(path, text)
      if (!Buffer.from(text).equals(bytes)) vault.locked.add(path)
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
  /** Notes with links that nobody can read or save, by their new path. */
  unread: string[]
}

export async function planLinks(root: string, oldPath: string, newPath: string): Promise<LinkPlan> {
  const moves = new Map((await notesAt(oldPath)).map((path) => [path, newPath + path.slice(oldPath.length)]))
  const vault = await readVault(root)
  const { paths, contents, locked, unread } = vault
  const plan: LinkPlan = { edits: [], broken: 0, unread: unread.map((path) => moves.get(path) ?? path) }
  const aliases = vaultAliases(vault)
  const planner = renamePlanner({ paths, moves, root, aliases })
  const edits = new Map<string, LinkEdit>()
  const after = new Map<string, string>()
  const changed = new Map<string, ChangedHeadings>()
  let seen = 0
  for (const [old, content] of contents) {
    if (++seen % 100 === 0) await yieldToLoop()
    const { edit, broken } = planner.edit(old, content)
    plan.broken += broken
    const path = moves.get(old) ?? old
    const left = edit !== null && locked.has(old)
    after.set(path, left ? content : edit?.after ?? content)
    if (left) {
      plan.unread.push(path)
      plan.broken += edit.links
    }
    if (!edit || left) continue
    edits.set(path, edit)
    const headings = { before: headingsOf(content), after: headingsOf(edit.after) }
    if (headings.after.some(({ text }, i) => text !== headings.before[i]?.text)) changed.set(path, headings)
  }
  // A heading that names the note has new words now, and links can lead to it.
  if (changed.size) {
    const moved = (path: string): string => moves.get(path) ?? path
    const more = await followHeadings({
      contents: after, locked: new Set([...locked].map(moved)), changed, paths: paths.map(moved), pause: yieldToLoop,
      aliases: aliases.map(({ alias, path }) => ({ alias, path: moved(path) }))
    })
    plan.broken += more.broken + more.wrong
    plan.unread = [...new Set([...plan.unread, ...more.left])]
    for (const [path, edit] of more.edits) {
      const first = edits.get(path)
      edits.set(path, first ? { ...edit, before: first.before, links: first.links + edit.links } : edit)
    }
  }
  plan.edits = [...edits.values()]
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
  if (vault.locked.has(path)) throw new Error('This note is not saved as UTF-8 text.')
  const renamed = renameHeading(path, before, heading, words)
  const note: LinkEdit = { path, before, after: renamed.content, links: 0 }
  const { from, to } = renamed
  const { edits, broken, wrong, left } = await followHeadings({
    contents: new Map(vault.contents).set(path, renamed.content), locked: vault.locked,
    changed: new Map([[path, { before: renamed.before, after: renamed.after, words: { from, to } }]]),
    paths: vault.paths, aliases: vaultAliases(vault), pause: yieldToLoop
  })
  const own = edits.get(path)
  edits.delete(path)
  return {
    note: own ? { ...own, before } : note, edits: [...edits.values()], broken, wrong, twin: hasTwin(renamed),
    unread: [...vault.unread, ...left]
  }
}
