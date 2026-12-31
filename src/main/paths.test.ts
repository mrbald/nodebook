import { describe, it, expect } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { join, parse } from 'path'
import { tmpdir } from 'os'
import { fileNamed, withinRoot, ignoredInVault, reallyWithinRoot, validName } from './paths'

const parent = realpathSync(tmpdir())
const root = join(parent, 'vault')

describe('validName', () => {
  it('takes one path segment that the sidebar will show', () => {
    expect(validName(' Ada Lovelace ')).toBe('Ada Lovelace')
    for (const name of ['', '.', '..', 'a/b', 'a\\b', '.archive', ' .hidden']) expect(validName(name)).toBeNull()
  })
})

describe('reallyWithinRoot', () => {
  it('refuses a path that passes through a symbolic link', () => {
    const work = realpathSync(mkdtempSync(join(parent, 'nodebook-paths-')))
    const vault = join(work, 'vault')
    try {
      mkdirSync(join(vault, 'real'), { recursive: true })
      mkdirSync(join(work, 'outside'))
      symlinkSync(join(work, 'outside'), join(vault, 'people'))
      symlinkSync(join(work, 'nowhere'), join(vault, 'dangling'))
      for (const path of ['', 'real', 'new/deep']) expect(reallyWithinRoot(vault, join(vault, path))).toBe(true)
      for (const path of ['people', 'people/new', 'dangling', '../outside']) {
        expect(reallyWithinRoot(vault, join(vault, path))).toBe(false)
      }
      // The disk goes up from where the link leads, not from the vault.
      expect(reallyWithinRoot(vault, `${vault}/people/../real`)).toBe(false)
      expect(reallyWithinRoot(vault, `${vault}/people\\..\\real`)).toBe(false)
      expect(reallyWithinRoot(vault, `${vault}/real/a..b`)).toBe(true)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})

describe('fileNamed', () => {
  it('finds a file only by the exact spelling of its name and folders', () => {
    const vault = realpathSync(mkdtempSync(join(parent, 'nodebook-paths-')))
    const named = (path: string): boolean => fileNamed(vault, join(vault, path))
    try {
      mkdirSync(join(vault, 'People'))
      for (const name of ['Ada.md', 'Zo\u00eb.md', 'Zoe\u0308 2.md']) writeFileSync(join(vault, 'People', name), '')
      for (const name of ['Ada.md', 'Zo\u00eb.md', 'Zoe\u0308 2.md']) expect(named(join('People', name))).toBe(true)
      for (const path of ['People/ada.md', 'people/Ada.md', 'People/Gone.md', 'People']) expect(named(path)).toBe(false)
      renameSync(join(vault, 'People', 'Ada.md'), join(vault, 'People', 'ada.md'))
      expect(named('People/Ada.md')).toBe(false)
      expect(named('People/ada.md')).toBe(true)
    } finally {
      rmSync(vault, { recursive: true, force: true })
    }
  })
})

describe('withinRoot', () => {
  it('accepts the root itself and files inside it', () => {
    expect(withinRoot(root, root)).toBe(true)
    expect(withinRoot(root, `${root}/a.md`)).toBe(true)
    expect(withinRoot(root, `${root}/deep/dir/b.md`)).toBe(true)
  })

  it('rejects the sibling-prefix trick (/vault2)', () => {
    expect(withinRoot(root, `${root}2/a.md`)).toBe(false)
  })

  it('rejects .. traversal that escapes the root', () => {
    expect(withinRoot(root, `${root}/../../etc/passwd`)).toBe(false)
    expect(withinRoot(root, `${root}/a/../../../etc/passwd`)).toBe(false)
  })

  it('accepts .. segments that stay inside the root', () => {
    expect(withinRoot(root, `${root}/a/../b.md`)).toBe(true)
  })

  it('rejects unrelated absolute paths', () => {
    expect(withinRoot(root, join(parent, 'other', 'note.md'))).toBe(false)
  })

  it('accepts descendants when the vault is the volume root', () => {
    const volume = parse(root).root
    expect(withinRoot(volume, root)).toBe(true)
  })
})

describe('ignoredInVault', () => {
  it('ignores dot-dirs inside the vault', () => {
    const ig = ignoredInVault(root)
    expect(ig(join(root, '.nodebook', 'index.db'))).toBe(true)
    expect(ig(join(root, '.git', 'HEAD'))).toBe(true)
    expect(ig(join(root, 'sub', '.hidden'))).toBe(true)
  })

  it('does not ignore normal notes', () => {
    const ig = ignoredInVault(root)
    expect(ig(root)).toBe(false)
    expect(ig(join(root, 'note.md'))).toBe(false)
    expect(ig(join(root, 'sub', 'note.md'))).toBe(false)
  })

  it('still watches a vault that lives under a dotted ancestor', () => {
    const dottedRoot = join(parent, '.local', 'share', 'notes')
    const ig = ignoredInVault(dottedRoot)
    expect(ig(dottedRoot)).toBe(false)
    expect(ig(join(dottedRoot, 'note.md'))).toBe(false)
    expect(ig(join(dottedRoot, '.nodebook', 'index.db'))).toBe(true)
  })
})
