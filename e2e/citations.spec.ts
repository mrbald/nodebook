import { test, expect, launchElectron, closeElectron } from './electron'
import { passageText } from './passage'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdtempSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

// D2 — provenance UX: a distilled note's `cite::` frontmatter shows as a Sources
// list; clicking a citation opens its source note scrolled to the
// cited character span, which is highlighted.

const projectRoot = resolve(__dirname, '..')

let app: ElectronApplication
let page: Page

const SOURCE = '# Source Book\n\nThe quick brown fox jumps over the lazy dog, and faction arises from liberty.\n'
const WEB_SOURCE = 'https://example.test/official/guidance/' + 'long-section-'.repeat(20)
const NOTE = `---
kind: claim
source: source-book.md
cite:
  - chunk: 1
    span: 15-34
    where: "Page 3"
    quote: "The quick brown fox"
  - chunk: 2
    quote-only: true
    where: "Page 4"
    quote: "This excerpt has no verified source position."
---
# Extended republic

source:: [[source-book]]

A large republic dilutes faction. See [[Missing appendix]].
`

test.beforeAll(async () => {
  test.setTimeout(45_000)
  const vaultDir = mkdtempSync(join(tmpdir(), 'nodebook-cite-'))
  mkdirSync(vaultDir, { recursive: true })
  writeFileSync(join(vaultDir, 'source-book.md'), SOURCE)
  writeFileSync(join(vaultDir, 'concept.md'), NOTE)
  writeFileSync(join(vaultDir, 'supporting-note.md'), '# Supporting note\n\nSee [[concept]].\n')
  writeFileSync(join(vaultDir, 'duplicate-location.md'), NOTE.replace('"Page 3"', '"source-book"'))
  writeFileSync(join(vaultDir, 'missing-source.md'), NOTE.replace('source-book.md', 'not-in-vault.md'))
  writeFileSync(join(vaultDir, 'web-source.md'), `---\nkind: document\ndocument: "${WEB_SOURCE}"\n---\n\n# Web source\n`)
  const userDataDir = mkdtempSync(join(tmpdir(), 'nodebook-cite-userdata-'))

  app = await launchElectron({
    args: [projectRoot],
    env: { ...process.env, NODEBOOK_USER_DATA: userDataDir, NODEBOOK_E2E: '1' }
  })
  page = await app.firstWindow()
  await app.evaluate(({ dialog, ipcMain, shell }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    ipcMain.removeHandler('distill:figures')
    ipcMain.handle('distill:figures', (_event, path: string) => /[/\\]concept\.md$/.test(path) ? [{
      id: 'a'.repeat(64), ext: 'png', label: 'Republic map', location: 'Page 3'
    }] : [])
    shell.openExternal = async (url: string) => {
      Object.assign(globalThis, { panelTestOpenedUrl: url })
    }
  }, vaultDir)
  await page.waitForSelector('.open-btn')
  await page.getByRole('button', { name: 'Open vault' }).click()
  await page.waitForSelector('.tree-file')
})

test.afterAll(async () => {
  await closeElectron(app)
})

test('Sources exposes a keyboard passage action and retains static excerpts', async () => {
  // Open the distilled note.
  await page.locator('.tree-file', { hasText: 'concept' }).click()
  await expect(page.locator('.cm-content')).toContainText('A large republic dilutes faction.')

  // Its frontmatter cite surfaces as a Sources entry.
  await expect(page.locator('.sources')).toBeVisible()
  const panel = page.locator('.backlinks')
  const cite = panel.locator('button.source-cite')
  await expect(cite).toHaveCount(1)
  // It says WHERE the passage is, in a reader's terms, and shows the quote —
  // never a pair of character offsets.
  await expect(cite.locator('.source-span')).toHaveText('Page 3')
  await expect(cite.locator('.source-quote')).toContainText('The quick brown fox')
  const excerpt = panel.locator('.source-cite').filter({ hasText: 'This excerpt has no verified source position.' })
  await expect(excerpt).toBeVisible()
  await expect(panel.getByRole('button', { name: /no verified source position/i })).toHaveCount(0)
  await expect(panel.getByText('Missing appendix', { exact: true })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Missing appendix' })).toHaveCount(0)
  const figure = panel.getByRole('region', { name: 'Source figures' }).getByRole('button', { name: /Republic map/ })
  await expect(figure).toBeVisible()
  await expect(panel.getByRole('heading', { name: /Links & properties|Linked notes/ })).toBeVisible()
  await expect(panel.getByRole('heading', { name: 'Backlinks' })).toBeVisible()

  await cite.press('Enter')
  await expect(page.locator('.cm-content')).toContainText('The quick brown fox')
  // ...scrolled to the cited span, which is highlighted.
  await expect.poll(() => passageText(page)).toBe('The quick brown fox')
  await page.getByRole('button', { name: '← Back to concept' }).click()
  await expect(page.locator('.cm-content')).toContainText('A large republic dilutes faction.')
  await expect(cite).toBeFocused()
  await expect(figure).toBeVisible()
  await cite.click()
  await expect.poll(() => passageText(page)).toBe('The quick brown fox')
})

test('missing sources are static, and web documents use a named external control', async () => {
  const tree = page.locator('.file-tree')
  const panel = page.locator('.backlinks')
  await tree.getByRole('button', { name: 'missing-source', exact: true }).click()
  await expect(panel.locator('.source-cite')).toHaveCount(2)
  await expect(panel.locator('.source-cite').filter({ hasText: 'The quick brown fox' })).toBeVisible()
  await expect(panel.locator('button.source-cite')).toHaveCount(0)

  await tree.getByRole('button', { name: 'duplicate-location', exact: true }).click()
  const repeated = panel.locator('button.source-cite')
  await expect(repeated).toContainText('source-book')
  await expect(repeated.locator('.source-span')).toHaveCount(0)

  await tree.getByRole('button', { name: 'web-source', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'Source document' })).toBeVisible()
  const external = panel.getByRole('link', { name: /open source website/i })
  await expect(external).toBeVisible()
  await expect(panel).not.toContainText(WEB_SOURCE)
  await external.press('Enter')
  await expect.poll(() => app.evaluate(() =>
    (globalThis as typeof globalThis & { panelTestOpenedUrl?: string }).panelTestOpenedUrl
  )).toBe(WEB_SOURCE)
})
