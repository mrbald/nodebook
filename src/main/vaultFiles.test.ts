import * as fs from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFolder, createNote, moveUnlessTaken, planHeading, planLinks, readVault } from './vaultFiles'
import { atomicWrite, writeNew } from './diskWrite'

const hook = vi.hoisted(() => ({ afterMkdir: null as (() => void) | null, diskFull: false, onFull: null as (() => void) | null, noLinks: false }))
vi.mock('fs', async (original) => {
  const real = await original<typeof import('fs')>()
  return {
    ...real,
    mkdirSync: (...args: Parameters<typeof real.mkdirSync>) => {
      const made = real.mkdirSync(...args)
      hook.afterMkdir?.()
      return made
    },
    linkSync: (...args: Parameters<typeof real.linkSync>) => {
      if (hook.noLinks) throw Object.assign(new Error('Not supported.'), { code: 'ENOTSUP' })
      real.linkSync(...args)
    },
    writeFileSync: (...[file, content, options]: Parameters<typeof real.writeFileSync>) => {
      if (!hook.diskFull) return real.writeFileSync(file, content, options)
      real.writeFileSync(file, String(content).slice(0, 3), options)
      hook.onFull?.()
      throw Object.assign(new Error('No space left.'), { code: 'ENOSPC' })
    }
  }
})

let work: string
let vault: string
beforeEach(() => {
  work = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'nodebook-vault-files-')))
  vault = join(work, 'vault')
  fs.mkdirSync(vault)
})
afterEach(() => {
  hook.afterMkdir = null
  hook.diskFull = false
  hook.onFull = null
  hook.noLinks = false
  fs.rmSync(work, { recursive: true, force: true })
})

const at = (path: string): string => join(vault, path)
const read = (path: string): string => fs.readFileSync(at(path), 'utf8')
function write(path: string, content: string): void {
  fs.mkdirSync(dirname(at(path)), { recursive: true })
  fs.writeFileSync(at(path), content)
}

describe('creating', () => {
  it('makes the note and its folders', () => {
    expect(createNote(vault, at('people'), 'Ada')).toEqual({ path: at('people/Ada.md'), content: '# Ada\n\n' })
    expect(read('people/Ada.md')).toBe('# Ada\n\n')
    expect(createFolder(vault, vault, 'people')).toBeNull()
  })

  it('never replaces a note that appears meanwhile', () => {
    hook.afterMkdir = () => fs.writeFileSync(at('people/Ada.md'), 'theirs')
    expect(createNote(vault, at('people'), 'Ada')).toBeNull()
    expect(read('people/Ada.md')).toBe('theirs')
  })

  it('leaves nothing behind when a write fails part-way', () => {
    write('Theirs.md', 'theirs')
    hook.diskFull = true
    expect(() => writeNew(at('Plan.map.md'), 'a long outline')).toThrow('No space left.')
    expect(writeNew(at('Theirs.md'), 'mine')).toBe(false)
    hook.diskFull = false
    expect(read('Theirs.md')).toBe('theirs')
    expect(writeNew(at('Plan.map.md'), 'a long outline')).toBe(true)
    expect(read('Plan.map.md')).toBe('a long outline')
  })

  it('leaves a file that another program put there while a write fails', () => {
    hook.diskFull = true
    hook.onFull = () => {
      hook.diskFull = false
      fs.writeFileSync(at('theirs'), 'theirs')
      fs.renameSync(at('theirs'), at('Plan.map.md'))
    }
    expect(() => writeNew(at('Plan.map.md'), 'a long outline')).toThrow('No space left.')
    expect(read('Plan.map.md')).toBe('theirs')
  })

  it('leaves text that another program saved into the new file while a write fails', () => {
    hook.diskFull = true
    hook.onFull = () => {
      hook.diskFull = false
      fs.writeFileSync(at('Plan.map.md'), 'theirs')
    }
    expect(() => writeNew(at('Plan.map.md'), 'a long outline')).toThrow('No space left.')
    expect(read('Plan.map.md')).toBe('theirs')
  })

  it('makes a file on a disk without links, and never replaces one there', () => {
    hook.noLinks = true
    expect(writeNew(at('Plan.map.md'), 'mine')).toBe(true)
    expect(writeNew(at('Plan.map.md'), 'again')).toBe(false)
    expect(read('Plan.map.md')).toBe('mine')
    expect(fs.readdirSync(vault)).toEqual(['Plan.map.md'])
  })

  it.skipIf(process.platform === 'win32')('keeps a private file private', () => {
    const mode = (path: string): string => (fs.statSync(at(path)).mode & 0o777).toString(8)
    for (const kept of [0o600, 0o664, 0o400]) {
      write('Diary.md', 'old')
      fs.chmodSync(at('Diary.md'), kept)
      expect(atomicWrite(at('Diary.md'), 'new')).toBe(true)
      expect([read('Diary.md'), mode('Diary.md')]).toEqual(['new', kept.toString(8)])
      fs.rmSync(at('Diary.md'))
    }
  })

  it('makes a note with a text of its own', () => {
    expect(createNote(vault, vault, 'Ada.md', 'mine')).toEqual({ path: at('Ada.md'), content: 'mine' })
    expect(read('Ada.md')).toBe('mine')
    expect(createNote(vault, vault, 'Ada', 'other')).toBeNull()
  })

  it('makes nothing behind a symbolic link', () => {
    const outside = join(work, 'outside')
    fs.mkdirSync(outside)
    fs.symlinkSync(outside, at('people'))
    expect(createNote(vault, at('people'), 'Ada')).toBeNull()
    expect(createNote(vault, at('people/deep'), 'Ada')).toBeNull()
    expect(createFolder(vault, at('people'), 'deep')).toBeNull()
    expect(fs.readdirSync(outside)).toEqual([])
  })
})

it('moves a note only to a free name', () => {
  write('Old.md', 'old')
  write('New.md', 'theirs')
  expect(moveUnlessTaken(at('Old.md'), at('New.md'))).toBe(false)
  expect([read('Old.md'), read('New.md')]).toEqual(['old', 'theirs'])
  expect(moveUnlessTaken(at('Old.md'), at('Free.md'))).toBe(true)
  expect(read('Free.md')).toBe('old')
})

it('changes only upper and lower case, unless another file has that exact name', () => {
  write('Ada.md', 'ada')
  write('Notes/One.md', 'one')
  expect(moveUnlessTaken(at('Ada.md'), at('ada.md'))).toBe(true)
  expect(moveUnlessTaken(at('Notes'), at('notes'))).toBe(true)
  expect(fs.readdirSync(vault).sort()).toEqual(['ada.md', 'notes'])
  expect([read('ada.md'), read('notes/One.md')]).toEqual(['ada', 'one'])

  // The window joins a folder with a slash, which Windows takes as well.
  expect(moveUnlessTaken(`${at('notes')}/One.md`, at('notes/one.md'))).toBe(true)

  write('Both.md', 'first')
  write('both.md', 'second')
  // Only some disks keep both. There, neither may replace the other.
  if (fs.readdirSync(vault).includes('Both.md') && fs.readdirSync(vault).includes('both.md')) {
    expect(moveUnlessTaken(at('Both.md'), at('both.md'))).toBe(false)
    expect(read('Both.md')).toBe('first')
  }
})

it('reads the vault again when a note appears meanwhile', async () => {
  write('Ada.md', 'ada')
  const real = fs.promises.readFile
  const spy = vi.spyOn(fs.promises, 'readFile').mockImplementationOnce(async (...args) => {
    write('sub/Late.md', 'late')
    return real(...args)
  })
  expect((await readVault(vault)).paths.sort()).toEqual([at('Ada.md'), at('sub/Late.md')])
  spy.mockRestore()
})

it('gives up on a vault that never stops changing, instead of planning with an old list', async () => {
  write('Ada.md', 'ada')
  const real = fs.promises.readFile
  let n = 0
  const spy = vi.spyOn(fs.promises, 'readFile').mockImplementation(async (...args) => {
    write(`sub/Late ${n++}.md`, 'late')
    return real(...args)
  })
  await expect(readVault(vault)).rejects.toThrow('keep coming or going')
  spy.mockRestore()
})

describe('planning a rename', () => {
  it('uses the text and aliases on disk now', async () => {
    write('a/Old.md', '')
    write('b/Old.md', '')
    write('Ada.md', '---\naliases: [New]\n---\n')
    write('a/Links.md', '[[Old]]')
    write('Alias.md', '[[New]]')
    const plan = await planLinks(vault, at('a/Old.md'), at('a/New.md'))
    expect(plan.edits.map(({ path, after }) => [path, after])).toEqual([
      [at('a/Links.md'), '[[New]]'],
      [at('Alias.md'), '[[Ada]]']
    ])
  })

  it('leaves the headings of a note that cannot be saved, and the links to them', async () => {
    write('Plan.md', '# Old [[Plan]]\n')
    fs.writeFileSync(at('Outline.md'), Buffer.from('# See [[Plan#Old Plan]] [[Plan]]\n\nCaf\xe9\n', 'latin1'))
    write('Index.md', '[[Outline#See Plan#Old Plan Plan]]\n')
    const heading = await planHeading(vault, at('Plan.md'), read('Plan.md'), { index: 0, source: 'Old [[Plan]]' }, 'New')
    expect([heading.edits, heading.unread, heading.broken]).toEqual([[], [at('Outline.md')], 1])
    const note = await planLinks(vault, at('Plan.md'), at('Next.md'))
    expect(note.edits.map(({ path }) => path)).toEqual([at('Next.md')])
    // The reader hears of these before the rename.
    expect([note.unread, note.broken]).toEqual([[at('Outline.md')], 2])
  })

  it('follows a heading that names the renamed note', async () => {
    write('Plan.md', '# Plan\n')
    write('Outline.md', '# See [[Plan]]\n')
    write('Index.md', '[[Outline#See Plan]] [[Plan]]\n')
    const plan = await planLinks(vault, at('Plan.md'), at('New.md'))
    expect(plan.edits.map(({ path, before, after }) => [path.slice(vault.length + 1), before, after]).sort()).toEqual([
      ['Index.md', '[[Outline#See Plan]] [[Plan]]\n', '[[Outline#See New]] [[New]]\n'],
      ['Outline.md', '# See [[Plan]]\n', '# See [[New]]\n']
    ])
    expect(plan.broken).toBe(0)
  })
})

describe('planHeading', () => {
  it('plans the note with the heading as one write, and the other notes after it', async () => {
    const write = (path: string, text: string): string => {
      fs.writeFileSync(join(vault, path), text)
      return join(vault, path)
    }
    const plan = write('Plan.md', '---\naliases: [P]\n---\n# Plan\n\n[[#Old]]\n\n## Old\n')
    const links = write('Links.md', '[[P#Old]] [[Plan#Plan]]\n')
    write('Else.md', '# Old\n\n[[#Old]]\n')
    const heading = { index: 1, source: 'Old' }
    const text = fs.readFileSync(plan, 'utf8')
    expect(await planHeading(vault, plan, text, heading, 'New')).toEqual({
      note: {
        path: plan,
        before: text,
        after: '---\naliases: [P]\n---\n# Plan\n\n[[#New]]\n\n## New\n',
        links: 1
      },
      edits: [{ path: links, before: '[[P#Old]] [[Plan#Plan]]\n', after: '[[P#New]] [[Plan#Plan]]\n', links: 1 }],
      broken: 0, wrong: 0, twin: false, unread: []
    })
    expect(await planHeading(vault, plan, text, heading, 'plan')).toMatchObject({ twin: true, broken: 2, note: { links: 0 } })
    await expect(planHeading(vault, join(vault, 'Gone.md'), text, heading, 'New')).rejects.toThrow('could not be read')
  })

  it('refuses a note that is not the one the reader saw, even with the same words at the same place', async () => {
    const path = join(vault, 'Twice.md')
    fs.writeFileSync(path, '# Old\n\nfirst\n\n# Old\n\nsecond\n')
    const seen = '# Old\n\nsecond\n'
    await expect(planHeading(vault, path, seen, { index: 0, source: 'Old' }, 'New')).rejects.toThrow('The note changed')
  })

  it('follows a heading that itself holds a link to the renamed one', async () => {
    const path = at('Plan.md')
    write('Plan.md', '# Old\n\n## See [[#Old]]\n\n### Then [[#See #Old]]\n')
    write('Links.md', '[[Plan#See #Old]]\n')
    const plan = await planHeading(vault, path, read('Plan.md'), { index: 0, source: 'Old' }, 'New')
    expect(plan.note.after).toBe('# New\n\n## See [[#New]]\n\n### Then [[#See #New]]\n')
    expect(plan.edits.map(({ after }) => after)).toEqual(['[[Plan#See #New]]\n'])
    expect(plan.broken).toBe(0)
  })

  it('follows such headings into other notes, and one after another', async () => {
    write('Plan.md', '# Old\n')
    write('Outline.md', '# See [[Plan#Old]]\n')
    write('Index.md', '[[Outline#See Plan#Old]]\n')
    const chain = (word: string): string => {
      let text = `Plan#${word}`
      return Array.from({ length: 9 }, (_, i) => {
        const line = `# ${i} [[${text}]]\n`
        text = `#${i} ${text}`
        return line
      }).join('\n')
    }
    write('Chain.md', chain('Old'))
    const plan = await planHeading(vault, at('Plan.md'), read('Plan.md'), { index: 0, source: 'Old' }, 'New')
    expect(Object.fromEntries(plan.edits.map(({ path, after }) => [path.slice(vault.length + 1), after]))).toEqual({
      'Outline.md': '# See [[Plan#New]]\n', 'Index.md': '[[Outline#See Plan#New]]\n', 'Chain.md': chain('New')
    })
    expect([plan.broken, plan.wrong]).toEqual([0, 0])
  })
})
