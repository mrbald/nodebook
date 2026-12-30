import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { SaveOutlineRequest } from '../shared/types'
import { VaultIndex } from './indexer'
import { NOT_MERGED, readOutlineFile, saveOutline } from './outlineFile'
import { readVault } from './vaultFiles'

let root: string
let index: VaultIndex
/** Runs between the save's own check and the last one before replacing. */
let meanwhile: () => void

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'outline-file-')))
  mkdirSync(join(root, 'sub'))
  index = new VaultIndex(':memory:')
  meanwhile = () => {}
  note('Alpha.md', '# Alpha\n\n[[Beta]]')
  note('Beta.md', '# Beta')
  note('sub/Same.md', '# Same')
  note('Same.md', '# Same')
})
afterEach(() => {
  index.close()
  rmSync(root, { recursive: true, force: true })
})

function note(name: string, text: string): string {
  const path = join(root, name)
  writeFileSync(path, text)
  index.indexFile(path, text)
  return path
}

const save = async (file: SaveOutlineRequest['file'], names: string[], links: SaveOutlineRequest['links'] = []) => saveOutline({
  root, ...await readVault(root),
  replace: (path, content, canReplace) => {
    meanwhile()
    if (!canReplace()) return false
    writeFileSync(path, content)
    return true
  }
}, { file, links, notes: names.map((name, i) => ({ path: join(root, name), parent: i ? join(root, names[0]) : null })) })

it('makes a new outline beside a note, with the shortest links that reach each note', async () => {
  const path = join(root, 'sub', 'Plan.map.md')
  expect(await save({ name: 'Plan.md', beside: join(root, 'sub/Same.md') }, ['sub/Same.md', 'Alpha.md', 'Same.md', 'Gone.md'], [
    { from: join(root, 'Alpha.md'), relation: 'bad]] [[text', to: join(root, 'Same.md') }
  ])).toEqual({ status: 'saved', path, added: 3, skipped: [join(root, 'Gone.md')] })
  const text = readFileSync(path, 'utf8')
  expect(text).toMatch(/^# Plan\n\n- \[\[(.+)\]\]\n {2}- \[\[Alpha\]\]\n {2}- \[\[(.+)\]\]\n$/)
  const resolve = index.linkResolver()
  expect([...text.matchAll(/\[\[(.+)\]\]/g)].map(([, target]) => resolve(target, path).id))
    .toEqual(['sub/Same.md', 'Alpha.md', 'Same.md'].map((name) => join(root, name)))
})

it('never replaces a file that has the name', async () => {
  const path = note('Plan.map.md', 'Mine.')
  expect(await save({ name: 'Plan' }, ['Alpha.md'])).toEqual({ status: 'taken' })
  expect(readFileSync(path, 'utf8')).toBe('Mine.')
})

it('adds to an outline only while it is what the suggestion was based on', async () => {
  const base = '- [[Alpha]] mine\r\n'
  const path = note('Mine.map.md', base)
  writeFileSync(path, base + '- typed\r\n')
  expect(await save({ path, base }, ['Alpha.md', 'Beta.md'])).toEqual({ status: 'changed' })
  writeFileSync(path, base)
  meanwhile = () => writeFileSync(path, 'Newer.')
  expect(await save({ path, base }, ['Alpha.md', 'Beta.md'])).toEqual({ status: 'changed' })
  expect(readFileSync(path, 'utf8')).toBe('Newer.')
  meanwhile = () => {}
  writeFileSync(path, base)
  expect(await save({ path, base }, ['Alpha.md', 'Beta.md'])).toMatchObject({ status: 'saved', added: 1 })
  expect(readFileSync(path, 'utf8')).toBe(base + '  - [[Beta]]\r\n')
  rmSync(path)
  expect(await save({ path, base }, ['Beta.md'])).toEqual({ status: 'changed' })
})

it('chooses link texts from the files on disk, not from the index', async () => {
  // Another program makes this neighbour, and the index does not know yet.
  writeFileSync(join(root, 'sub/Beta.md'), 'Another Beta.')
  const path = join(root, 'sub/Plan.map.md')
  expect(await save({ name: 'Plan', beside: join(root, 'sub/Same.md') }, ['Beta.md'])).toMatchObject({ status: 'saved' })
  const [, target] = /\[\[(.+)\]\]/.exec(readFileSync(path, 'utf8'))!
  expect(target).not.toBe('Beta')
  index.indexFile(join(root, 'sub/Beta.md'), 'Another Beta.')
  expect(index.linkResolver()(target, path).id).toBe(join(root, 'Beta.md'))
})

it('asks again when a ticked note now stands for another note', async () => {
  const base = '- [[Alpha]]\n'
  const path = note('Mine.map.md', base)
  writeFileSync(join(root, 'Beta.md'), '# Beta\n\nsame_as:: [[Charlie]]')
  writeFileSync(join(root, 'Charlie.md'), '# Charlie')
  for (const file of [{ name: 'Plan' }, { path, base }]) {
    expect(await save(file, ['Alpha.md', 'Beta.md'])).toEqual({ status: 'changed', notes: true })
  }
  // The note above a ticked one counts too.
  expect(await save({ name: 'Plan' }, ['Beta.md', 'Alpha.md'])).toEqual({ status: 'changed', notes: true })
  expect(readFileSync(path, 'utf8')).toBe(base)
  expect(readdirSync(root)).not.toContain('Plan.map.md')
  expect(await save({ name: 'Plan' }, ['Alpha.md', 'Charlie.md'])).toMatchObject({ status: 'saved', added: 2 })
})

it('writes only relationships the notes still have', async () => {
  const names = ['Alpha.md', 'Beta.md', 'Zed.md']
  const [alpha, beta, zed] = names.map((name) => join(root, name))
  writeFileSync(zed, '# Zed')
  const links = [
    { from: alpha, relation: 'links to', to: beta }, { from: beta, relation: 'supports', to: zed },
    { from: alpha, relation: 'supports', to: zed }
  ]
  writeFileSync(alpha, '[[Beta]]\n\nsupports:: Zed')
  writeFileSync(beta, 'supports:: [[Zed]]')
  await save({ name: 'One' }, names, links)
  const edges = (name: string): string[] => readFileSync(join(root, name), 'utf8').split('## Edges')[1]?.trim().split('\n') ?? []
  expect(edges('One.map.md')).toEqual(['- [[Alpha]] links to [[Beta]]', '- [[Beta]] supports [[Zed]]'])
  writeFileSync(beta, '[[Zed]]')
  await save({ name: 'Two' }, names, links)
  expect(edges('Two.map.md')).toEqual(['- [[Alpha]] links to [[Beta]]'])
})

it('refuses notes of a book that is not merged, and says why', async () => {
  expect(await save({ name: 'Book' }, ['.distill/run-1/notes/Idea.md'])).toEqual({ status: 'refused', reason: NOT_MERGED })
  expect(readdirSync(root).filter((name) => name.includes('.map'))).toEqual([])
})

it('refuses bad names, other places and files that are not text', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'outline-outside-'))
  try {
    symlinkSync(outside, join(root, 'link'))
    writeFileSync(join(outside, 'Far.map.md'), '')
    for (const file of [
      { name: '../Up' }, { name: '.hidden' }, { name: '.map.md' },
      { name: 'Plan', beside: join(outside, 'x.md') }, { name: 'Plan', beside: join(root, 'link', 'x.md') },
      { path: join(outside, 'Far.map.md'), base: '' }, { path: join(root, 'link', 'Far.map.md'), base: '' },
      // Windows takes `link/..` out of a path before it follows the link, so there these stay in the vault.
      ...(process.platform === 'win32' ? [] : [
        { path: `${root}/link/../${basename(outside)}/Far.map.md`, base: '' }, { name: 'Plan', beside: `${root}/link/../Alpha.md` }
      ]),
      { path: join(root, 'Alpha.md'), base: '# Alpha\n\n[[Beta]]' }
    ]) expect(await save(file, ['Beta.md'])).toMatchObject({ status: 'refused' })
    const latin = join(root, 'Latin.map.md')
    writeFileSync(latin, Buffer.from([0x2d, 0x20, 0xe9]))
    const { text, blocked } = readOutlineFile(root, latin)
    expect(blocked).toBeTruthy()
    expect(await save({ path: latin, base: text }, ['Beta.md'])).toMatchObject({ status: 'refused' })
    expect(readdirSync(outside)).toEqual(['Far.map.md'])
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})
