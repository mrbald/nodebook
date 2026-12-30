import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve, sep } from 'path'

// The relation-typing bridge: naming an untyped [[link]] in the map writes a
// `relation:: [[target]]` field to the *source note*, and the edge re-renders
// typed (the bare links_to is superseded). Editing the map edits the notes.
const projectRoot = resolve(__dirname, '..')
const fixtureVault = join(__dirname, 'fixtures', 'vault')
// Latin-1, as some older editors save it: the byte E9 is not valid UTF-8.
const LATIN = Buffer.from('Caf\u00e9 with [[Graph Model]].\n', 'latin1')

let app: ElectronApplication
let page: Page
let vaultDir: string

test.beforeAll(async () => {
  vaultDir = mkdtempSync(join(tmpdir(), 'nodebook-rel-'))
  cpSync(fixtureVault, vaultDir, {
    recursive: true,
    filter: (src) => !src.split(sep).includes('.nodebook')
  })
  for (const folder of ['home', 'work']) {
    mkdirSync(join(vaultDir, folder))
    writeFileSync(join(vaultDir, folder, 'Sam.md'), folder === 'work' ? '---\naliases: [Doctor]\n---\n' : '# Sam\n')
  }
  writeFileSync(join(vaultDir, 'home', 'Visit.md'), 'Saw [[Doctor]].\n')
  writeFileSync(join(vaultDir, 'Latin.md'), LATIN)
  const userDataDir = mkdtempSync(join(tmpdir(), 'nodebook-rel-userdata-'))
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
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
})

test.afterAll(async () => {
  await closeElectron(app)
})

test('naming a link writes a field to the note and the edge becomes typed', async () => {
  await page.locator('.graph-open-btn', { hasText: 'Map' }).click()
  await expect(page.locator('.graph-view')).toBeVisible()

  // Select welcome (the focus note) → its outbound links show in the inspector.
  await page.locator('.graph-node.is-focus').click()
  const row = page.locator('.graph-insp-edge', { hasText: 'Graph Model' })
  await expect(row.locator('.graph-insp-rel')).toContainText('links_to')

  // Name the link "cites".
  await row.locator('.graph-insp-name').click()
  await page.locator('.graph-insp-input').fill('cites')
  await page.locator('.graph-insp-input').press('Enter')

  // The note is rewritten + re-indexed; the edge is now typed (links_to dropped).
  // This round-trip (write field → harvest → buildGraph dedup → render) only
  // succeeds if the `cites:: [[Graph Model]]` field actually landed in the note.
  await expect(
    page.locator('.graph-insp-edge', { hasText: 'Graph Model' }).locator('.graph-insp-rel')
  ).toContainText('cites')
})

test('naming an alias link keeps the note it leads to, not a namesake nearby', async () => {
  await page.keyboard.press('Escape')
  await page.locator('.graph-close').click()
  await page.locator('.tree-file', { hasText: 'Visit' }).click()
  await page.locator('.graph-open-btn', { hasText: 'Map' }).click()
  await page.locator('.graph-node.is-focus').click()
  await page.locator('.graph-insp-edge', { hasText: 'Sam' }).locator('.graph-insp-name').click()
  await page.locator('.graph-insp-input').fill('friend')
  await page.locator('.graph-insp-input').press('Enter')
  await expect.poll(() => readFileSync(join(vaultDir, 'home', 'Visit.md'), 'utf8'))
    .toBe('Saw [[Doctor]].\nfriend:: [[work/Sam]]\n')
})

test('a relationship that cannot be saved says why and leaves the note alone', async () => {
  await page.locator('.graph-close').click()
  await page.locator('.tree-file', { hasText: 'Latin' }).click()
  await page.locator('.graph-open-btn', { hasText: 'Map' }).click()
  await page.locator('.graph-node.is-focus').click()
  await page.locator('.graph-insp-edge', { hasText: 'Graph Model' }).locator('.graph-insp-name').click()
  await page.locator('.graph-insp-input').fill('cites')
  await page.locator('.graph-insp-input').press('Enter')
  await expect(page.locator('.graph-insp-edge').getByRole('alert')).toHaveText('This note is not saved as UTF-8 text.')
  expect(readFileSync(join(vaultDir, 'Latin.md'))).toEqual(LATIN)
})
