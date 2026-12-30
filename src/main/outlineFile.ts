import { existsSync, readFileSync } from 'fs'
import { dirname, join } from 'path'
import type { targetResolver } from '../shared/markdown/resolveTarget'
import type { SaveOutlineRequest, SaveOutlineResult } from '../shared/types'
import type { GraphRows } from './graph'
import { addToOutline } from './outlineText'
import { ignoredInVault, reallyWithinRoot, validName, withinRoot } from './paths'
import { linkText } from './renameLinks'
import { writeNew } from './vaultFiles'
import { noteSpace } from './vaultThemes'

/** Reading and saving `.map.md` files for the outline suggestions. */

export const NOT_MERGED = 'These notes are not in the vault until you merge.'
const NOT_TEXT = 'This outline is not saved as UTF-8 text.'
const NOT_HERE = 'Only an outline in the open vault can be changed.'

/** An outline's text, or why it cannot be changed. */
export function readOutlineFile(root: string, path: string): { text: string; blocked?: string } {
  if (!/\.map\.md$/i.test(path) || !reallyWithinRoot(root, path) || ignoredInVault(root)(path)) {
    return { text: '', blocked: NOT_HERE }
  }
  const bytes = readFileSync(path)
  const text = bytes.toString('utf8')
  return Buffer.from(text).equals(bytes) ? { text } : { text, blocked: NOT_TEXT }
}

export interface OutlineVault {
  root: string
  rows: GraphRows
  /** The vault's own link rules, maps included. */
  resolve: ReturnType<typeof targetResolver>
  /** Replace a file at once, unless the last check says no. */
  replace: (path: string, content: string, canReplace: () => boolean) => boolean
}

/** Add notes to an outline, or make a new one. Never replaces a file that has
 * the new name, or an outline that changed since its suggestion was made. */
export function saveOutline(
  { root, rows, resolve, replace }: OutlineVault, { file, notes, links }: SaveOutlineRequest
): SaveOutlineResult {
  const refused = (reason: string): SaveOutlineResult => ({ status: 'refused', reason })
  if (notes.some(({ path }) => withinRoot(join(root, '.distill'), path))) return refused(NOT_MERGED)
  if (!notes.length) return refused('Tick at least one note.')

  const { canon, positions, documents } = noteSpace(root, rows)
  const compose = (path: string, content: string, title: string): ReturnType<typeof addToOutline> =>
    addToOutline(content, {
      title,
      notes: notes.map((note) => ({ path: canon(note.path), parent: note.parent === null ? null : canon(note.parent) })),
      links: links.filter(({ relation }) => /^[^[\]\r\n]+$/.test(relation))
        .map(({ from, relation, to }) => ({ from: canon(from), relation: relation.trim(), to: canon(to) })),
      note: (target) => {
        const { id, sharedAlias } = resolve(target, path)
        return sharedAlias || id.startsWith('ghost:') ? undefined : canon(id)
      },
      link: (note) => positions.has(note) && !documents.has(note) && existsSync(note)
        ? linkText(note, path, root, resolve) : undefined
    })

  if ('path' in file) {
    const { path, base } = file
    const expected = Buffer.from(base)
    const unchanged = (): boolean => existsSync(path) && readFileSync(path).equals(expected)
    if (!existsSync(path)) return { status: 'changed' }
    const { blocked } = readOutlineFile(root, path)
    if (blocked) return refused(blocked)
    if (!unchanged()) return { status: 'changed' }
    const { text, added, skipped } = compose(path, base, '')
    if (added && !replace(path, text, unchanged)) return { status: 'changed' }
    return { status: 'saved', path, added, skipped }
  }

  const name = validName(file.name.trim().replace(/\.md$/i, '').replace(/\.map$/i, ''))
  if (!name) return refused('That name cannot be used for a file.')
  const dir = file.beside === undefined ? root : dirname(file.beside)
  const path = join(dir, `${name}.map.md`)
  if (!existsSync(dir) || !reallyWithinRoot(root, dir) || ignoredInVault(root)(path)) {
    return refused('An outline has to be saved inside the open vault.')
  }
  const { text, added, skipped } = compose(path, '', name)
  if (!added) return refused('None of these notes can be linked to.')
  return writeNew(path, text) ? { status: 'saved', path, added, skipped } : { status: 'taken' }
}
