import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

// `status:: active` in the sidebar search lists notes by property. The right
// panel runs the same search, and any other text still searches for words.
const projectRoot = resolve(__dirname, '..')

let app: ElectronApplication
let page: Page
let box: Locator
let hits: Locator
let vaultDir: string

const tree = (name: string): Locator => page.locator('.file-tree').getByRole('button', { name, exact: true })

test.beforeAll(async () => {
  test.setTimeout(45_000)
  vaultDir = mkdtempSync(join(tmpdir(), 'nodebook-propsearch-'))
  mkdirSync(join(vaultDir, 'a'))
  const notes: Record<string, string> = {
    Ada: '---\naliases: [Countess]\n---\n# Ada\n',
    // Sorts before the note at the top of the vault, and must not be taken for it.
    'a/Ada': '# The other Ada\n',
    Engine: '# Engine\n\nstatus:: active\nworks_with:: [[Countess]]\nauthor:: [[Countess]]\n',
    Loom: '---\n"price [USD]": 10\nStatus: Active\nauthor: "[[Ada]]"\n---\n# Loom\n',
    Notes: '# Notes\n\nstatus:: done\nauthor:: Ada\n',
    Prose: '# Prose\n\nThe status is active. In C++ this is std::vector.\n'
  }
  for (const [name, text] of Object.entries(notes)) writeFileSync(join(vaultDir, `${name}.md`), text)
  const userDataDir = mkdtempSync(join(tmpdir(), 'nodebook-propsearch-userdata-'))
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
  box = page.getByRole('textbox', { name: 'Search notes' })
  hits = page.locator('.search-results .search-result-title')
  await expect(tree('Prose')).toBeVisible()
})

test.afterAll(async () => {
  await closeElectron(app)
})

test.afterEach(async () => {
  await box.fill('')
})

test('a property search lists the notes and shows the value that matched', async () => {
  await box.fill('STATUS:: active')
  await expect(hits).toHaveText(['Engine', 'Loom'])
  await expect(page.locator('.search-result-snippet mark')).toHaveText(['active', 'Active'])

  await box.fill('status::')
  await expect(hits).toHaveText(['Engine', 'Loom', 'Notes'])

  await box.fill('author:: [[Ada]]')
  await expect(hits).toHaveText(['Engine', 'Loom'])
  await expect(page.locator('.search-result-snippet mark')).toHaveText(['[[Countess]]', '[[Ada]]'])

  await box.fill('author:: Ada')
  await expect(hits).toHaveText(['Notes'])

  await box.fill('status:: paused')
  await expect(page.locator('.search-empty')).toHaveText('No matches.')
})

test('the results keep their keys and Show on map', async () => {
  await box.fill('status:: active')
  await expect(hits).toHaveCount(2)
  await box.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.search-hit').nth(1)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.cm-content')).toContainText('Loom')
  await expect(page.getByRole('button', { name: 'Show Engine on map' })).toBeVisible()
})

test('other text still searches for words', async () => {
  await box.fill('status active')
  await expect(hits.filter({ hasText: 'Prose' })).toHaveCount(1)
  await box.fill('std::vector')
  await expect(hits).toHaveText(['Prose'])
})

test('the right panel searches for a property or its value, and links still open', async () => {
  await tree('Engine').click()
  const panel = page.getByRole('complementary', { name: 'Note connections' })

  await panel.getByRole('button', { name: 'active', exact: true }).click()
  await expect(box).toHaveValue('status:: active')
  await expect(box).toBeFocused()
  await expect(hits).toHaveText(['Engine', 'Loom'])

  await panel.getByRole('button', { name: 'status', exact: true }).click()
  await expect(box).toHaveValue('status::')
  await expect(hits).toHaveText(['Engine', 'Loom', 'Notes'])

  // The panel shows "works with", but the note says `works_with`.
  await panel.getByRole('button', { name: 'works with', exact: true }).click()
  await expect(box).toHaveValue('works_with::')
  await expect(hits).toHaveText(['Engine'])

  await panel.getByRole('button', { name: 'Countess', exact: true }).first().click()
  await expect(box).toHaveValue('works_with::')
  await expect(panel.getByRole('button', { name: 'Countess', exact: true })).toHaveCount(0)
  await expect(panel.locator('.backlinks-item').first()).toHaveText('Engine')
})

test('a property the search box would read otherwise is not a button', async () => {
  await tree('Loom').click()
  const panel = page.getByRole('complementary', { name: 'Note connections' })
  await expect(panel.getByText('price [USD]')).toBeVisible()
  await expect(panel.getByRole('button', { name: '10', exact: true })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Active', exact: true })).toBeVisible()
})

test('the quick open box offers the same search', async () => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('status:: done')
  await page.keyboard.press('Enter')
  await expect(box).toHaveValue('status:: done')
  await expect(hits).toHaveText(['Notes'])
})

test('a saved change updates the results on screen', async () => {
  await box.fill('status:: active')
  await expect(hits).toHaveText(['Engine', 'Loom'])
  writeFileSync(join(vaultDir, 'Loom.md'), '---\nStatus: done\n---\n# Loom\n')
  await expect(hits).toHaveText(['Engine'])
})
