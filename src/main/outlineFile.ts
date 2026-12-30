import { existsSync, readFileSync } from 'fs'
import { dirname, join } from 'path'
import { linkText } from '../shared/markdown/linkText'
import { targetResolver } from '../shared/markdown/resolveTarget'
import type { SaveOutlineRequest, SaveOutlineResult } from '../shared/types'
import { noteAliases, SAME_AS, type GraphRows } from './graph'
import { frontmatterKind, harvest, headerAliases } from './harvest'
import { addToOutline, PLAIN_LINK } from './outlineText'
import { ignoredInVault, reallyWithinRoot, validName, withinRoot } from './paths'
import { writeNew } from './diskWrite'
import type { VaultText } from './vaultFiles'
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

export interface OutlineVault extends Pick<VaultText, 'paths' | 'contents'> {
  root: string
  /** Replace a file at once, unless the last check says no. */
  replace: (path: string, content: string, canReplace: () => boolean) => boolean
}

/** The rows an index of these files would have. Only relationships that say what
 * is the same note, or that come from `sources`, are read: parsing every note
 * of a large vault takes too long. */
function rowsFrom(contents: ReadonlyMap<string, string>, sources: ReadonlySet<string>): GraphRows {
  const rows: GraphRows = { files: [], triples: [] }
  for (const [path, content] of contents) {
    if (/\.map\.md$/i.test(path)) continue
    rows.files.push({ path, title: null, kind: frontmatterKind(content), aliases: headerAliases(content) })
    if (!sources.has(path) && !content.includes(SAME_AS)) continue
    for (const triple of harvest(path, content).triples) rows.triples.push({ ...triple, source_file: path })
  }
  return rows
}

/** Add notes to an outline, or make a new one. Never replaces a file that has
 * the new name, or an outline that changed since its suggestion was made. What
 * the notes say comes from disk, because the index can be a moment behind. */
export function saveOutline(
  { root, paths, contents, replace }: OutlineVault, { file, notes, links }: SaveOutlineRequest
): SaveOutlineResult {
  const refused = (reason: string): SaveOutlineResult => ({ status: 'refused', reason })
  if (notes.some(({ path }) => withinRoot(join(root, '.distill'), path))) return refused(NOT_MERGED)
  if (!notes.length) return refused('Tick at least one note.')

  const rows = rowsFrom(contents, new Set(links.map(({ from }) => from)))
  const space = noteSpace(root, rows)
  const { canon, positions, documents } = space
  // A suggestion names each note by the file it stands for. If that is another
  // file now, the reader has not seen the note that would be saved.
  const moved = (path: string | null): boolean => path !== null && canon(path) !== path
  if (notes.some(({ path, parent }) => moved(path) || moved(parent))) return { status: 'changed', notes: true }

  const relationship = (from: string, relation: string, to: string): string => JSON.stringify([from, relation, to])
  const written = new Set(rows.triples.flatMap(({ source_file, relation, object, plain }) => {
    const { id, ambiguous } = space.resolve(object, source_file)
    return plain || ambiguous ? [] : relationship(canon(source_file), relation, canon(id))
  }))
  // The outline's own links can name maps too.
  const resolve = targetResolver(paths, noteAliases(rows.files))
  const compose = (path: string, content: string, title: string): ReturnType<typeof addToOutline> =>
    addToOutline(content, {
      title,
      notes,
      links: links.filter(({ from, relation, to }) => /^[^[\]\r\n]+$/.test(relation) &&
        written.has(relationship(from, relation === PLAIN_LINK ? 'links_to' : relation, to))),
      note: (target) => {
        const { id, sharedAlias } = resolve(target, path)
        return sharedAlias || id.startsWith('ghost:') ? undefined : canon(id)
      },
      link: (note) => positions.has(note) && !documents.has(note)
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
