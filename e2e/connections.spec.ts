import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve, sep } from 'path'

// The right-side Connections panel lists a note's outbound links/properties and
// its backlinks — but a note that references *itself* is noise, not navigation,
// so self-references are filtered from both sections.
const projectRoot = resolve(__dirname, '..')
const fixtureVault = join(__dirname, 'fixtures', 'vault')

let app: ElectronApplication
let page: Page

test.beforeAll(async () => {
  // This spec sorts first, so its beforeAll pays the cold electron-launch +
  // index-build cost; give the *setup* hook headroom (the test itself still
  // runs under the 10s ceiling).
  test.setTimeout(45_000)
  const vaultDir = mkdtempSync(join(tmpdir(), 'nodebook-conn-'))
  cpSync(fixtureVault, vaultDir, {
    recursive: true,
    filter: (src) => !src.split(sep).includes('.nodebook')
  })
  // A note that links to itself *and* to a real neighbour, present at startup so
  // it is indexed by the open-scan (deterministic — no watcher race).
  writeFileSync(
    join(vaultDir, 'SelfRef.md'),
    '# SelfRef\n\nThis mentions [[SelfRef]] itself, plus [[Graph Model]].\n'
  )
  for (const dir of ['alpha', 'beta']) {
    mkdirSync(join(vaultDir, dir))
    writeFileSync(join(vaultDir, dir, 'Twin.md'), `# Twin\n\nI live in ${dir}.\n`)
    writeFileSync(join(vaultDir, dir, `From-${dir}.md`), `# From-${dir}\n\nSee [[Twin]].\n`)
  }
  const findings = [19, 2, 10, 1].map(n => `Finding ${n}`)
  writeFileSync(
    join(vaultDir, 'Findings index.md'),
    `# Findings index\n\n${findings.map(name => `[[${name}]]`).join('\n')}\n`
  )
  for (const name of findings) {
    writeFileSync(join(vaultDir, `${name}.md`), `# ${name}\n\nSee [[Findings index]].\n`)
  }
  const userDataDir = mkdtempSync(join(tmpdir(), 'nodebook-conn-userdata-'))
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

test('vault controls stay aligned with and without a note at both window widths', async () => {
  const sidebar = page.locator('.sidebar')
  const open = sidebar.getByRole('button', { name: 'Open vault', exact: true })
  const create = sidebar.getByRole('button', { name: 'New vault', exact: true })
  const map = sidebar.getByRole('button', { name: 'Whole vault map', exact: true })
  const search = sidebar.getByRole('textbox', { name: 'Search notes', exact: true })
  const resize = async (width: number): Promise<void> => {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size, 730), width)
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
  }
  const assertAligned = async (): Promise<void> => {
    const [openBox, createBox, mapBox, searchBox] = await Promise.all(
      [open, create, map, search].map((control) => control.boundingBox())
    )
    if (!openBox || !createBox || !mapBox || !searchBox) throw new Error('Vault control is missing')
    expect(openBox.x).toBeCloseTo(searchBox.x, 0)
    expect(mapBox.x).toBeCloseTo(searchBox.x, 0)
    expect(mapBox.width).toBeCloseTo(searchBox.width, 0)
    expect(createBox.x + createBox.width).toBeCloseTo(searchBox.x + searchBox.width, 0)
    expect(openBox.y).toBeCloseTo(createBox.y, 0)
    expect(openBox.width).toBeCloseTo(createBox.width, 0)
  }
  try {
    for (const width of [1100, 820]) {
      await resize(width)
      await expect(page.locator('.empty')).toHaveText('Select a note')
      await expect(page.locator('.backlinks')).toHaveCount(0)
      await assertAligned()
    }
    await page.locator('.tree-file', { hasText: 'SelfRef' }).click()
    for (const width of [820, 1100]) {
      await resize(width)
      await assertAligned()
      const panel = page.locator('.backlinks')
      const link = panel.getByRole('button', { name: 'Graph Model', exact: true })
      await expect(link).toBeVisible()
      const bounds = await panel.boundingBox()
      if (!bounds) throw new Error('Connections panel is missing')
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
      await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    }
  } finally {
    await resize(1100)
  }
})

test('the Connections panel hides self-references', async () => {
  await page.locator('.tree-file', { hasText: 'SelfRef' }).click()
  const panel = page.locator('.backlinks')

  // The real outbound link to a neighbour shows…
  await expect(panel.locator('.outbound-item', { hasText: 'Graph Model' })).toBeVisible()
  // …but the [[SelfRef]] self-link is filtered out of both Links and Backlinks.
  await expect(panel.locator('.outbound-item', { hasText: 'SelfRef' })).toHaveCount(0)
  await expect(panel.locator('.backlinks-item', { hasText: 'SelfRef' })).toHaveCount(0)
})

test('links, outbound rows, and incoming backlinks agree for same-name notes', async () => {
  const fromBeta = page.locator('.file-tree').getByRole('button', { name: 'From-beta', exact: true })
  await fromBeta.click()
  await page.locator('.cm-wikilink').filter({ hasText: 'Twin' }).click()
  await expect(page.locator('.cm-content')).toContainText('I live in beta.')
  const panel = page.locator('.backlinks')
  await expect(panel.locator('.backlinks-item')).toHaveText(['From-beta'])
  await fromBeta.click()
  await panel.locator('.outbound-item.is-link').filter({ hasText: 'Twin' }).click()
  await expect(page.locator('.cm-content')).toContainText('I live in beta.')
})

test('the Connections panel orders numbered outbound links and backlinks naturally', async () => {
  await page.locator('.file-tree').getByRole('button', { name: 'Findings index', exact: true }).click()
  const panel = page.getByRole('complementary', { name: 'Note connections' })
  const names = ['Finding 1', 'Finding 2', 'Finding 10', 'Finding 19']
  await expect(panel.locator('.outbound-item.is-link')).toHaveText(names)
  await expect(panel.locator('.backlinks-item.is-link')).toHaveText(names)
})
