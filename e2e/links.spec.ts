import { test, expect, launchElectron, expectElectronExit } from './electron'
import { passageText } from './passage'
import type { ElectronApplication, Page } from '@playwright/test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const QUOTE = 'The engine weaves algebraic patterns.'
const BOOK = `# Book\n\n${QUOTE}\n`
const START = BOOK.indexOf(QUOTE)
const CLAIM = `---
kind: claim
source: Book.md
cite:
  - chunk: 1
    span: ${START}-${START + QUOTE.length}
    quote: "${QUOTE}"
---

# Claim

See [[Book]].
`

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

async function launch(notes: Record<string, string>, settings = ''): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-links-'))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  if (settings) writeFileSync(join(profile, 'settings.toml'), settings)
  for (const [path, content] of Object.entries(notes)) write(path, content)
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: profile }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vault)
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
}

test.afterEach(async () => {
  // A failed assertion can leave a dialog open, which would block a normal close.
  if (app && !closed) {
    expectElectronExit(app)
    const exited = app.waitForEvent('close')
    await app.evaluate(({ app }) => setImmediate(() => app.exit())).catch(() => {})
    await exited
  }
  rmSync(work, { recursive: true, force: true })
})

function write(path: string, content: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true })
  writeFileSync(join(vault, path), content)
}
const disk = (path: string): string => readFileSync(join(vault, path), 'utf8')
const note = (name: string) => page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}$`) })
const editor = () => page.locator('.cm-content')
const dialog = () => page.getByRole('dialog')
const choose = (name: string) => dialog().getByRole('button', { name, exact: true }).click()

async function rename(item: ReturnType<typeof note>, to: string): Promise<void> {
  await item.click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename' }).click()
  await page.locator('.modal-input').fill(to)
  await choose('Rename')
}

test('renaming a note updates links, including in the open note with unsaved edits', async () => {
  await launch({
    'Target.md': '# Target\n',
    'Links.md': '# Links\n\n[[Target]] and [[Target#Part|alias]], not `[[Target]]`.\n',
    'Plan.map.md': '# Plan\n\n- [[Target]]\n'
  })
  await note('Links').click()
  await editor().click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await page.keyboard.insertText('Unsaved [[Target]].\n')
  await expect(page.locator('.tree-file.active .tree-dirty')).toBeVisible()

  await rename(note('Target'), 'Цель')
  await expect(dialog()).toContainText('Update 4 links in 2 notes?')
  await choose('Update')

  await expect(note('Цель')).toBeVisible()
  await expect(editor()).toContainText('Unsaved Цель.')
  await expect(page.locator('.cm-wikilink.is-ghost')).toHaveCount(0)
  await expect(page.locator('.tree-file.active .tree-dirty')).toHaveCount(0)
  expect(disk('Links.md')).toBe(
    '# Links\n\n[[Цель]] and [[Цель#Part|alias]], not `[[Target]]`.\nUnsaved [[Цель]].\n')
  expect(disk('Plan.map.md')).toBe('# Plan\n\n- [[Цель]]\n')

  // The open note itself can be renamed, and its links still open.
  await rename(note('Links'), 'Renamed links')
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Renamed links')
  await expect(dialog()).toHaveCount(0)
  await page.locator('.cm-wikilink', { hasText: 'alias' }).click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Цель')
})

test('a rename can change only upper and lower case', async () => {
  await launch({ 'ada.md': '# Ada\n', 'Links.md': 'See [[ada]].\n' })
  await note('Links').click()
  await rename(note('ada'), 'Ada')
  await expect(dialog()).toContainText('Update 1 link in 1 note?')
  await choose('Update')
  await expect(note('Ada')).toBeVisible()
  await expect(page.locator('.tree-file')).toHaveCount(2)
  await expect.poll(() => disk('Links.md')).toBe('See [[Ada]].\n')
  await page.locator('.cm-wikilink').click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Ada')
})

test('an alias still opens its note after a rename, even when the new name is that alias', async () => {
  await launch({
    'Ada.md': '---\naliases: [Countess]\n---\n# Ada\n',
    'Other.md': '# Other\n',
    'Links.md': 'Met [[Countess]].\n'
  })
  await rename(note('Ada'), 'Lovelace')
  await expect(note('Lovelace')).toBeVisible()
  await expect(dialog()).toHaveCount(0)
  expect(disk('Links.md')).toBe('Met [[Countess]].\n')

  await rename(note('Other'), 'Countess')
  await expect(dialog()).toContainText('Update 1 link in 1 note?')
  await choose('Update')
  await expect(note('Countess')).toBeVisible()
  await expect.poll(() => disk('Links.md')).toBe('Met [[Lovelace]].\n')
  await note('Links').click()
  await page.locator('.cm-wikilink', { hasText: 'Lovelace' }).click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Lovelace')
})

test('Rename only leaves links alone, and Cancel changes nothing', async () => {
  await launch({ 'Target.md': '# Target\n', 'Links.md': 'See [[Target]].\n' })
  await rename(note('Target'), 'Moved')
  await choose('Cancel')
  await expect(note('Target')).toBeVisible()
  expect(existsSync(join(vault, 'Moved.md'))).toBe(false)

  await rename(note('Target'), 'Moved')
  await choose('Rename only')
  await expect(note('Moved')).toBeVisible()
  expect(disk('Links.md')).toBe('See [[Target]].\n')
})

test('Update works from the vault as it is then, not as it was when asked', async () => {
  await launch({ 'a/Old.md': '# Old\n', 'b/Links.md': 'See [[Old]].\n', 'b/Later.md': 'Nothing yet\n' })
  await note('Links').click()
  await rename(note('Old'), 'New')
  await expect(dialog()).toContainText('Update 1 link in 1 note?')
  // One note gets newer text, one its first link, and one takes the new name nearby.
  write('b/Links.md', 'Newer text about [[Old]].\n')
  write('b/Later.md', 'Now [[Old]]\n')
  write('b/New.md', 'Theirs\n')
  await choose('Update')

  await expect(editor()).toContainText('Newer text about')
  await expect.poll(() => [disk('b/Links.md'), disk('b/Later.md')])
    .toEqual(['Newer text about [[a/New]].\n', 'Now [[a/New]]\n'])
  expect(disk('b/New.md')).toBe('Theirs\n')
})

test('a note that cannot be read is left alone and named', async () => {
  test.skip(process.platform === 'win32' || process.getuid?.() === 0, 'requires POSIX permissions')
  await launch({ 'work/Target.md': '# Target\n', 'Locked.md': 'See [[work/Target]].\n', 'Steady.md': 'See [[work/Target]].\n' })
  chmodSync(join(vault, 'Locked.md'), 0o000)
  try {
    await rename(page.locator('.tree-folder', { hasText: 'work' }), 'job')
    await choose('Update')
    await expect(page.getByText('links were not updated in Locked.md')).toBeVisible()
  } finally {
    chmodSync(join(vault, 'Locked.md'), 0o644)
  }
  expect(disk('Locked.md')).toBe('See [[work/Target]].\n')
  expect(disk('Steady.md')).toBe('See [[job/Target]].\n')
})

test('a rename never replaces a file that appears at the last moment', async () => {
  await launch({ 'Old.md': '# Old\n', 'Links.md': 'See [[Old]].\n' })
  await note('Links').click()
  await rename(note('Old'), 'New')
  await expect(dialog()).toContainText('Update 1 link in 1 note?')
  write('Links.md', 'Newer text about [[Old]].\n')
  write('Seen.md', '')
  await expect(note('Seen')).toBeVisible() // both changes have reached the window
  // The rename looks at the old note twice: to check the new name, then to list what moves.
  await app.evaluate((_electron, dir) => {
    const fs = process.getBuiltinModule('node:fs')
    const stat = fs.promises.stat
    let looks = 0
    fs.promises.stat = (async (...args: Parameters<typeof stat>) => {
      if (String(args[0]).endsWith('Old.md') && ++looks === 2) fs.writeFileSync(`${dir}/New.md`, 'Theirs\n')
      return stat(...args)
    }) as typeof stat
  }, vault)
  await choose('Rename only')

  await expect(page.locator('.error-banner')).toContainText('Couldn\'t rename “Old”.')
  await expect(editor()).toContainText('Newer text about')
  expect(disk('New.md')).toBe('Theirs\n')
  expect(disk('Old.md')).toBe('# Old\n')
})

test('links are updated even when the index cannot be', async () => {
  await launch({ 'Old.md': '# Old\n', 'One.md': '[[Old]]\n', 'Two.md': '[[Old]]\n' })
  await rename(note('Old'), 'New')
  await expect(dialog()).toContainText('Update 2 links in 2 notes?')
  await app.evaluate(({ app }) => {
    const { createRequire } = process.getBuiltinModule('node:module')
    const { prototype } = createRequire(`${app.getAppPath()}/package.json`)('better-sqlite3')
    prototype.prepare = () => { throw new Error('database or disk is full') }
  })
  await choose('Update')

  await expect(note('New')).toBeVisible()
  await expect.poll(() => [disk('One.md'), disk('Two.md')]).toEqual(['[[New]]\n', '[[New]]\n'])
  await expect(page.getByText('Couldn\'t rename')).toHaveCount(0)
  await expect(page.getByText('links were not updated')).toHaveCount(0)
})

test('a question that replaces the rename question cancels the rename', async () => {
  await launch({ 'Old.md': '# Old\n', 'Links.md': 'See [[Old]].\n' }, '[editor]\nautosaveDelayMs = 4000\n')
  await page.locator('.settings-btn').click()
  await page.getByRole('button', { name: 'Edit the file' }).click()
  await editor().click()
  await page.keyboard.insertText('# mine\n')
  writeFileSync(join(work, 'profile/settings.toml'), '[editor]\nautosaveDelayMs = 4000\n# theirs\n')
  await rename(note('Old'), 'New')
  await expect(dialog()).toContainText('Update 1 link in 1 note?')
  await expect(dialog()).toContainText('“Settings” changed on disk', { timeout: 10_000 })
  await choose('Cancel')

  await expect(dialog()).toHaveCount(0)
  await expect(page.locator('main.editor-pane')).not.toHaveAttribute('inert')
  expect(existsSync(join(vault, 'Old.md'))).toBe(true)
  await rename(note('Old'), 'New')
  await choose('Update')
  await expect.poll(() => disk('Links.md')).toBe('See [[New]].\n')
})

test('a citation still opens its passage after the source note is renamed', async () => {
  await launch({ 'Book.md': BOOK, 'Claim.md': CLAIM })
  await note('Claim').click()
  await rename(note('Book'), 'Engine book')
  await expect(dialog()).toContainText('Update 2 links in 1 note?')
  await choose('Update')
  await expect.poll(() => disk('Claim.md')).toBe(
    CLAIM.replace('source: Book.md', 'source: Engine book.md').replace('[[Book]]', '[[Engine book]]'))

  await page.locator('.sources button.source-cite').click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Engine book')
  await expect.poll(() => passageText(page)).toBe(QUOTE)
})

test('following a missing link offers to create the note', async () => {
  await launch({
    'work/Links.md': '[[Beside|a new note]]\n\n[[people/Ada]]\n\nEnd\n',
    'work/Plan.map.md': '# Plan\n\n- [[Outline]]\n'
  })
  await note('Links').click()

  await page.locator('.cm-wikilink.is-ghost', { hasText: 'Ada' }).click()
  await expect(dialog()).toContainText('Create “people/Ada”?')
  await choose('Cancel')
  expect(existsSync(join(vault, 'people'))).toBe(false)

  await page.locator('.cm-wikilink.is-ghost', { hasText: 'Ada' }).click()
  await choose('Create')
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Ada')
  expect(disk('people/Ada.md')).toBe('# Ada\n\n')

  // The same by keyboard, from a cursor inside the link.
  await note('Links').click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Links')
  await page.locator('.cm-line', { hasText: 'End' }).click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Alt+Enter')
  await expect(dialog()).toContainText('Create “Beside”?')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Beside')
  expect(existsSync(join(vault, 'work/Beside.md'))).toBe(true)

  await note('Plan.map').click()
  await page.getByRole('button', { name: 'Outline', exact: true }).press('Enter')
  await expect(dialog()).toContainText('Create “Outline”?')
})

test('Reading view does not offer to create a note', async () => {
  await launch({ 'Links.md': '[[Missing]]\n' })
  await note('Links').click()
  await page.getByRole('button', { name: /^View/ }).click()
  await page.getByRole('menuitemradio', { name: 'Reading' }).click()
  await expect(editor()).toHaveAttribute('contenteditable', 'false')
  await page.locator('.cm-wikilink.is-ghost').click()
  await expect(dialog()).toHaveCount(0)
})
