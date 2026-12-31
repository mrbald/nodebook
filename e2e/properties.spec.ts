import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

// A YAML header, as Obsidian saves it, gives a note properties, links and other
// names. The editor, the side panel and the map must agree on where they lead.
const projectRoot = resolve(__dirname, '..')

const ADA = `---
aliases:
  - Countess of Lovelace
  - Diary
tags:
  - "#history"
  - computing
friend: "[[Charles Babbage]]"
born: 1815
mood: Diary
source: a letter
nested:
  skipped: value
---
# Ada Lovelace
`

let app: ElectronApplication
let page: Page
let vaultDir: string

const openNote = async (name: string): Promise<void> => {
  await page.locator('.tree-file', { hasText: name }).click()
  await expect(page.locator('.tree-file.active, .tree-file[aria-current]')).toContainText(name)
}

test.beforeAll(async () => {
  test.setTimeout(45_000)
  vaultDir = mkdtempSync(join(tmpdir(), 'nodebook-props-'))
  writeFileSync(join(vaultDir, 'Ada Lovelace.md'), ADA)
  writeFileSync(join(vaultDir, 'Charles Babbage.md'), '# Charles Babbage\n')
  writeFileSync(join(vaultDir, 'Diary.md'), '# Diary\n')
  writeFileSync(join(vaultDir, 'Log.md'), '# Log\n\nMet [[Countess of Lovelace]] and wrote it in my [[Diary]].\n')
  const userDataDir = mkdtempSync(join(tmpdir(), 'nodebook-props-userdata-'))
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

test('the side panel shows header properties and leaves the file alone', async () => {
  await openNote('Ada Lovelace')
  const section = page.locator('.backlinks section', { hasText: 'Links & properties' })
  await expect(section.locator('.outbound-relation')).toHaveText(['born', 'friend', 'Note links', 'mood', 'tags'])
  await expect(section.getByText('1815', { exact: true })).toBeVisible()
  // `mood` names a real note but has no brackets, so it is text and not a link.
  await expect(section.getByText('Diary', { exact: true })).toBeVisible()
  await expect(section.getByRole('button', { name: 'Diary' })).toHaveAttribute('title', 'Search for mood:: Diary')
  await expect(section.locator('.outbound-item', { hasText: 'computing' })).toBeVisible()
  await expect(section.locator('.outbound-item', { hasText: 'history' })).toHaveText('history')
  await section.getByRole('button', { name: 'Charles Babbage' }).first().click()
  await expect(page.locator('.backlinks-relation')).toHaveText(['friend', 'Note links'])
  expect(readFileSync(join(vaultDir, 'Ada Lovelace.md'), 'utf8')).toBe(ADA)
})

test('an alias leads to its note from the editor, the side panel and the map', async () => {
  await openNote('Log')
  const panel = page.locator('.backlinks')
  await expect(panel.getByRole('button', { name: 'Countess of Lovelace' })).toHaveAttribute('title', 'Ada Lovelace.md')
  // "Diary" is also one of Ada's aliases, but a real note has that name.
  await expect(panel.getByRole('button', { name: 'Diary' })).toHaveAttribute('title', 'Diary.md')

  const graph = await page.evaluate(async () => {
    const [log] = (await window.nodebook.backlinks('Diary')).map((b) => b.source_file)
    return window.nodebook.graph(log)
  })
  expect(graph.nodes.map((n) => n.label).sort()).toEqual(['Ada Lovelace', 'Diary', 'Log'])

  const pill = page.locator('.cm-content').getByText('Countess of Lovelace')
  await expect(pill).toBeVisible()
  await expect(pill).not.toHaveClass(/ghost/)
  await pill.click()
  await expect(page.locator('.cm-content')).toContainText('Ada Lovelace')
  await expect(panel.locator('.backlinks-item')).toHaveText('Log')
})

test('typing [[ offers an alias, including one saved a moment ago', async () => {
  await openNote('Charles Babbage')
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('---\naliases: Father of the computer\n---\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => readFileSync(join(vaultDir, 'Charles Babbage.md'), 'utf8')).toContain('aliases: Father')

  await openNote('Diary')
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('[[Father')
  const option = page.locator('.cm-tooltip-autocomplete li')
  await expect(option).toContainText('Father of the computer')
  await expect(option).toContainText('Charles Babbage')
  // The editor ignores Enter in the first 75 ms of the list, so that it is not hit by chance.
  await page.waitForTimeout(100)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => readFileSync(join(vaultDir, 'Diary.md'), 'utf8')).toContain('[[Father of the computer]]')
  await expect(page.locator('.backlinks').getByRole('button', { name: 'Father of the computer' }))
    .toHaveAttribute('title', 'Charles Babbage.md')
})
