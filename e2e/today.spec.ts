import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// Go > Today opens the note named after the reader's own date, and makes it if needed.
const PAGE = 'Journal/2026-12-30.md'

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

async function launch(notes: Record<string, string>, settings = ''): Promise<void> {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'nodebook-today-')))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  writeFileSync(join(profile, 'settings.toml'), settings)
  for (const [path, content] of Object.entries(notes)) write(path, content)
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: profile }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
  await page.clock.setFixedTime(new Date(2026, 11, 30, 9))
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vault)
  await openVault()
}

async function openVault(): Promise<void> {
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
  await expect(page.locator('.tree-file').first()).toBeVisible()
}

test.afterEach(async () => {
  if (app && !closed) {
    expectElectronExit(app)
    const exited = app.waitForEvent('close')
    await app.evaluate(({ app }) => setImmediate(() => app.exit())).catch(() => {})
    await exited
  }
  rmSync(work, { recursive: true, force: true })
})

const command = (...cmds: string[]): Promise<void> => app.evaluate(({ BrowserWindow }, cmds) => {
  for (const cmd of cmds) BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd)
}, cmds)
const read = (path: string): string => readFileSync(join(vault, path), 'utf8')
const editor = () => page.locator('.note-content .cm-content')
const activeNote = () => page.locator('.tree-file.active .tree-name')

function write(path: string, content: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true })
  writeFileSync(join(vault, path), content)
}

test('two quick presses make one note, ready to write in, and Today returns to its end', async () => {
  await launch({ 'Ada.md': '# Ada\n' })
  await command('today', 'today')
  await expect(activeNote()).toHaveText('2026-12-30')
  await expect(editor()).toBeFocused()
  await page.keyboard.type('First thought.')
  expect(readdirSync(join(vault, 'Journal'))).toEqual(['2026-12-30.md'])
  await expect(page.locator('.error')).toHaveCount(0)

  // With unsaved text on screen, Today only moves the cursor.
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Home')
  await command('today')
  await page.keyboard.type(' More.')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
  await expect.poll(() => read(PAGE)).toMatch(/First thought\. More\.\n?$/)
  expect(read(PAGE)).toMatch(/^# 2026-12-30\n/)

  await page.locator('.tree-file').filter({ hasText: /^Ada$/ }).click()
  await expect(activeNote()).toHaveText('Ada')
  await command('find-note')
  await page.getByRole('dialog', { name: 'Find a note or command' }).getByRole('combobox').fill('Today')
  await page.getByRole('option', { name: 'Today Command' }).click()
  await expect(activeNote()).toHaveText('2026-12-30')
  await expect(editor()).toBeFocused()
})

test('a long page opens at its end, and the next day has its own page', async () => {
  const long = `# 2026-12-30\n\n${Array.from({ length: 200 }, (_, i) => `Line ${i}.`).join('\n\n')}\n\nThe last line.`
  await launch({ [PAGE]: long })
  await command('today')
  await expect(editor().getByText('The last line.')).toBeInViewport()
  await page.clock.setFixedTime(new Date(2026, 11, 31, 0, 1))
  await command('today')
  await expect(activeNote()).toHaveText('2026-12-31')
  expect(read(PAGE)).toBe(long)
})

test('the folder is a setting, and one outside the vault is refused', async () => {
  await launch({ 'Ada.md': '# Ada\n' }, '[journal]\nfolder = "Notes/Daily"\n')
  await command('today')
  await expect(activeNote()).toHaveText('2026-12-30')
  expect(existsSync(join(vault, 'Notes/Daily/2026-12-30.md'))).toBe(true)
  expect(existsSync(join(vault, 'Journal'))).toBe(false)
  writeFileSync(join(work, 'profile', 'settings.toml'), '[journal]\nfolder = "../outside"\n')
  await page.reload()
  await openVault()
  await command('today')
  await expect(page.getByText('can\'t be used as the journal folder')).toBeVisible()
  expect(existsSync(join(work, 'outside'))).toBe(false)
})

test('Today uses a folder that was just changed in Settings, and is ready to write in', async () => {
  await launch({ 'Ada.md': '# Ada\n' }, '[journal]\nfolder = "Journal"\n')
  await page.locator('.tree-file').filter({ hasText: /^Ada$/ }).click()
  await command('mode-reading')
  await expect(editor()).toHaveAttribute('contenteditable', 'false')
  await page.getByRole('button', { name: '⚙ Settings' }).click()
  await page.getByRole('button', { name: 'Edit the file' }).click()
  const settings = page.locator('.settings-pane .cm-content, .settings-editor .cm-content').first()
  await settings.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  await page.keyboard.insertText('[journal]\nfolder = "Diary"\n')
  await command('today')
  await expect(activeNote()).toHaveText('2026-12-30')
  await expect(editor()).toBeFocused()
  await page.keyboard.type('Now.')
  await expect(editor()).toContainText('Now.')
  expect(readdirSync(vault).filter((name) => !name.startsWith('.')).sort()).toEqual(['Ada.md', 'Diary'])
})
