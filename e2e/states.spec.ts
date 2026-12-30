import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

// Empty/error states: opening a vault with no notes should explain what to do,
// not show a dead-end "Select a note" with nothing to select.
const projectRoot = resolve(__dirname, '..')

let app: ElectronApplication
let page: Page
let vaultDir: string

test.beforeAll(async () => {
  vaultDir = mkdtempSync(join(tmpdir(), 'nodebook-empty-')) // a vault with no .md
  const userDataDir = mkdtempSync(join(tmpdir(), 'nodebook-empty-userdata-'))
  app = await launchElectron({
    args: [projectRoot],
    env: { ...process.env, NODEBOOK_USER_DATA: userDataDir, NODEBOOK_E2E: '1' }
  })
  await app.evaluate(async ({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vaultDir)
  page = await app.firstWindow()
  await page.waitForSelector('.open-btn')
  await page.getByRole('button', { name: 'Open vault' }).click()
})

test.afterAll(async () => {
  await closeElectron(app)
})

test('an empty vault shows a friendly, instructive empty state', async () => {
  await expect(page.locator('.empty')).toContainText('no notes yet')
  await page.getByRole('button', { name: 'New note', exact: true }).click()
  await page.locator('.modal-input').fill('First')
  await page.locator('.modal-btn-primary').click()
  await expect(page.locator('.tree-file.active')).toHaveText('First')
})

test('an empty vault can start with example notes that do what they say', async () => {
  const notes = page.locator('.tree-file')
  await notes.filter({ hasText: /^First$/ }).click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Delete' }).click()
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (path) => { process.getBuiltinModule('fs').rmSync(path, { recursive: true }) }
  })
  await page.getByRole('button', { name: 'Move to Trash' }).click()
  await expect(page.locator('.empty')).toContainText('no notes yet')

  // Windows has no such permission for a folder.
  if (process.platform !== 'win32') {
    chmodSync(vaultDir, 0o555)
    await page.getByRole('button', { name: 'Add example notes' }).click()
    await expect(page.getByRole('alert')).toContainText('example')
    chmodSync(vaultDir, 0o755)
    await page.getByRole('alert').getByRole('button', { name: 'Dismiss' }).click()
  }

  // A folder of that name with the reader's own files stays theirs.
  mkdirSync(join(vaultDir, 'Examples'))
  writeFileSync(join(vaultDir, 'Examples/receipts.pdf'), 'mine')
  await page.getByRole('button', { name: 'Add example notes' }).click()
  const active = page.locator('.tree-file.active')
  await expect(active).toHaveText('Start here')
  await expect(notes).toHaveCount(5)
  expect(readdirSync(join(vaultDir, 'Examples'))).toEqual(['receipts.pdf'])
  expect(readFileSync(join(vaultDir, 'Examples 2/Start here.md'), 'utf8')).toContain('`Examples 2`')
  expect(readdirSync(join(vaultDir, 'Examples 2')).sort())
    .toEqual(['Ada Lovelace.md', 'Analytical Engine.md', 'Charles Babbage.md', 'Computing.map.md', 'Start here.md'])

  await expect(page.locator('.cm-note-list tbody tr')).toHaveText(['Charles Babbage1791', 'Ada Lovelace1815Charles Babbage'])

  const back = page.getByRole('button', { name: 'Back', exact: true })
  const link = (name: string) => page.locator('.cm-content .cm-wikilink', { hasText: name }).first()
  const panel = page.getByRole('complementary', { name: 'Note connections' })
  await link('Charles Babbage').click()
  await expect(active).toHaveText('Charles Babbage')
  await expect(panel).toContainText('Analytical Engine')
  await expect(panel).toContainText('Ada Lovelace')
  await back.click()
  await link('Computing.map').click()
  await expect(page.locator('.map-view')).toContainText('Machines')
  await back.click()
  await link('Ada Lovelace').click()
  await expect(active).toHaveText('Ada Lovelace')
  await panel.getByRole('button', { name: 'person', exact: true }).click()
  await expect(page.locator('.search-results .search-result-title')).toHaveText(['Ada Lovelace', 'Charles Babbage'])
})
