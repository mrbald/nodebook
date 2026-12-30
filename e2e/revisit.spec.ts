import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// Go > Revisit Notes brings back older notes. The answers are kept in the notes.
let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

async function launch(notes: Record<string, string>, settings = ''): Promise<void> {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'nodebook-revisit-')))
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
const entries = () => page.locator('.revisit-list li')
const titles = () => page.locator('.revisit-title')
const answer = (label: string, title: string) => page.getByRole('button', { name: `${label}: ${title}`, exact: true })

/** Every note was last changed in June. */
function write(path: string, content: string): void {
  const file = join(vault, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  const june = new Date(2026, 5, 10)
  utimesSync(file, june, june)
}

const DUE = '---\r\ntags: [a,  "b"] # mine\r\nrevisited: 2026-11-03\r\nrevisit: 2026-12-03 # soon\r\n---\r\n# Due\r\n\r\nWords to read again.\r\n'
const NOTES = {
  'Due.md': DUE,
  'Engine.md': '# Engine\n\nSee [[Loom]].\n',
  'Loom.md': '# Loom\n\nCards and thread.\n',
  'Later.md': '---\nrevisited: 2026-12-01\nrevisit: 2027-01-30\n---\n# Later\n',
  'Plan.map.md': '# Plan\n- one\n'
}

test('the start screen says when a note is due, and answers go into the note', async () => {
  await launch(NOTES)
  await page.getByRole('button', { name: 'Some notes are due for another look' }).click()
  await expect(page.getByRole('heading', { name: 'Revisit notes' })).toBeFocused()
  await expect(titles()).toHaveText(['Due', 'Loom', 'Engine'])
  await expect(entries().nth(0)).toContainText('due since 3 December')
  await expect(entries().nth(0)).toContainText('Words to read again.')
  await expect(entries().nth(1)).toContainText('1 note links here')
  await expect(entries().nth(2)).toContainText('not changed since June')

  await answer('Still useful', 'Due').click()
  await expect(titles()).toHaveText(['Loom', 'Engine'])
  // The last gap was 30 days, so the next is 60.
  expect(read('Due.md')).toBe(DUE.replace('2026-11-03', '2026-12-30').replace('2026-12-03', '2027-02-28'))
  await expect(page.getByRole('heading', { name: 'Revisit notes' })).toBeFocused()

  await answer('Not any more', 'Loom').click()
  await expect(titles()).toHaveText(['Engine'])
  expect(read('Loom.md')).toBe('---\nrevisited: 2026-12-30\nrevisit: never\n---\n' + NOTES['Loom.md'])
  expect(read('Engine.md')).toBe(NOTES['Engine.md'])

  // Nothing is due now, so the start screen is quiet.
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('.empty')).toHaveText('Select a note')

  // The files hold the answers: a new index gives the same list.
  await page.getByRole('textbox', { name: 'Search notes' }).fill('revisit::')
  await expect(page.locator('.search-results .search-result-title')).toHaveText(['Due', 'Later', 'Loom'])
  rmSync(join(vault, '.nodebook'), { recursive: true, force: true })
  await page.reload()
  await openVault()
  await command('revisit')
  await expect(titles()).toHaveText(['Engine'])

  await page.clock.setFixedTime(new Date(2027, 1, 28, 9))
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await command('revisit')
  await expect(titles()).toHaveText(['Later', 'Due', 'Engine'])
})

test('a note opened from the page leads back to it, and shows its new header', async () => {
  await launch(NOTES)
  await command('revisit')
  await titles().filter({ hasText: 'Engine' }).click()
  await expect(activeNote()).toHaveText('Engine')
  await editor().click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await page.keyboard.type('Unsaved words.')
  await page.getByRole('button', { name: '← Back to Revisit' }).click()
  // It was changed today, so it is no longer an old note. Loom still is.
  await expect(titles()).toHaveText(['Due', 'Loom'])
  expect(read('Engine.md')).toContain('Unsaved words.')

  await titles().filter({ hasText: 'Loom' }).click()
  await expect(activeNote()).toHaveText('Loom')
  await command('revisit')
  await answer('Still useful', 'Loom').click()
  await expect(titles()).toHaveText(['Due'])
  // Back leaves the page for the note under it.
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(activeNote()).toHaveText('Loom')
  await expect(editor()).toContainText('revisit: 2027-01-29')
  await expect(page.getByRole('button', { name: '← Back to Revisit' })).toHaveCount(0)
  const panel = page.getByRole('complementary', { name: 'Note connections' })
  await expect(panel.getByRole('button', { name: 'revisit', exact: true })).toBeVisible()
  await expect(panel.getByRole('button', { name: '2027-01-29', exact: true })).toBeVisible()
})

test('a note that cannot take an answer is left alone, and the page says so', async () => {
  const broken = '---\nrevisit:\n  - 2026-01-01\n  - never\n---\n# Broken\n'
  await launch({ 'Broken.md': broken })
  await command('revisit')
  await answer('Still useful', 'Broken').click()
  await expect(page.getByText("Couldn't write your answer")).toBeVisible()
  expect(read('Broken.md')).toBe(broken)
  await expect(titles()).toHaveText(['Broken'])
})

test('an answer never goes into a text the reader was not shown', async () => {
  await launch({ 'A.md': '# Apples\n\nRed.\n', 'B.md': '# Pears\n\nGreen.\n' })
  await command('revisit')
  await expect(titles()).toHaveCount(2)
  // Another program replaces the note, and the answer comes before the list follows.
  await app.evaluate(({ BrowserWindow }) => {
    const send = BrowserWindow.getAllWindows()[0].webContents
    const real = send.send.bind(send)
    send.send = (channel: string, ...args: unknown[]) => { if (channel === 'menu:command') real(channel, ...args) }
  })
  write('A.md', '# Oranges\n\nRound.\n')
  await answer('Not any more', await titles().nth(0).textContent() ?? '').click()
  await expect(page.getByText('It changed since this list was made')).toBeVisible()
  expect(read('A.md')).toBe('# Oranges\n\nRound.\n')
})

test('the list follows the date at midnight', async () => {
  await launch({ 'Later.md': '---\nrevisit: 2026-12-31\n---\n# Later\n\nWords.\n' })
  await page.clock.install({ time: new Date(2026, 11, 30, 23, 59, 30) })
  await page.reload()
  await openVault()
  await command('revisit')
  await expect(page.getByText('Nothing to revisit today.')).toBeVisible()
  await page.clock.runFor(61_000)
  await expect(titles()).toHaveText(['Later'])
})
