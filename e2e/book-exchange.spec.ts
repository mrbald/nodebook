import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Locator } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import type { BookProvenance } from '../src/shared/bookExchange'
import { test, expect, launchElectron, closeElectron } from './electron'

async function extractionPrompt(provenance: Locator): Promise<{ digest: string; messages: string[] }> {
  const template = provenance.locator('li').filter({ hasText: /^Extraction/ })
    .locator('.book-prompt-template')
  await template.getByText('Prompt template 2', { exact: true }).click()
  await expect(template.getByText(/\{\{SOURCE_CHUNK_TEXT\}\}/)).toBeVisible()
  const digest = template.locator('code')
  await expect(digest).toHaveText(/^[a-f0-9]{64}$/)
  return { digest: await digest.innerText(), messages: await template.locator('pre').allTextContents() }
}

test('reviews an archive and opens it as a staged book in a vault without a provider', async () => {
  test.setTimeout(35_000)
  const workspace = mkdtempSync(join(tmpdir(), 'nodebook-book-exchange-'))
  const origin = join(workspace, 'origin')
  const recipient = join(workspace, 'recipient')
  const profile = join(workspace, 'profile')
  for (const dir of [origin, recipient, profile]) mkdirSync(dir)
  const settings = join(profile, 'settings.toml')
  writeFileSync(settings, '[talk.chat]\nprovider = "anthropic"\nmodel = "claude-test"\n')
  const pdf = join(__dirname, 'fixtures', 'distill', 'attendance-chart.pdf')
  const sourceArchive = join(workspace, 'reading.nbbook')
  const excerptArchive = join(workspace, 'excerpts.nbbook')
  const reexportedArchive = join(workspace, 'shared-again.nbbook')
  const customFocus = 'Exact custom focus on attendance trends'
  const binary = process.env.NODEBOOK_SMOKE_BINARY
  const app = await launchElectron({
    executablePath: binary,
    args: binary ? [] : [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_USER_DATA: profile, NODEBOOK_E2E: '1' }
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate(() => {
      ;(window as unknown as Record<string, unknown>).__NODEBOOK_FAKE_EMBED__ = true
    })
    const choose = (path: string): Promise<void> => app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] })
    }, path)
    const saveTo = (path: string): Promise<void> => app.evaluate(({ dialog }, selected) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: selected })
    }, path)
    await choose(origin)
    await page.getByRole('button', { name: 'Open vault', exact: true }).click()

    await choose(pdf)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'distill'))
    await page.getByRole('dialog').getByRole('textbox').fill(customFocus)
    await page.getByRole('dialog').getByRole('button', { name: 'Distill', exact: true }).click()
    await page.getByRole('button', { name: 'Continue with extracted text' }).click()
    const exportButton = page.getByRole('button', { name: 'Export notes…' })
    await exportButton.click()
    const preview = page.getByRole('dialog', { name: 'Export distilled notes' })
    const publish = preview.getByRole('button', { name: 'Save notes…' })
    const reviewed = preview.getByLabel('I reviewed the included text and pictures for private details.')
    await expect(preview.getByRole('heading', { name: 'Notes and quotes' })).toBeVisible()
    await expect(preview.getByLabel('Include source text')).not.toBeChecked()
    await expect(preview.getByLabel('Include figures')).not.toBeChecked()
    await expect(preview.getByLabel('Include custom reading focus')).not.toBeChecked()
    await expect(preview.getByText(customFocus, { exact: true })).toHaveCount(0)
    await expect(publish).toBeDisabled()
    await preview.getByLabel('Include figures').check()
    await preview.getByRole('button', { name: 'Update preview' }).click()
    await expect(preview.getByText(/^Figures \(/)).toBeVisible()
    await saveTo(excerptArchive)
    await reviewed.check()
    await publish.click()
    await expect(preview).toBeHidden()
    expect(existsSync(excerptArchive)).toBe(true)

    await exportButton.click()
    await expect(preview.getByRole('heading', { name: 'Notes and quotes' })).toBeVisible()
    await preview.getByLabel('Title', { exact: true }).fill('Shared Attendance')
    await preview.getByLabel('Include custom reading focus').check()
    await preview.getByLabel('Include source text').check()
    await preview.getByLabel('Include figures').check()
    await preview.getByRole('button', { name: 'Update preview' }).click()
    await expect(preview.getByRole('heading', { name: 'Shared Attendance', exact: true })).toBeVisible()
    await expect(preview.getByText(customFocus, { exact: true })).toBeVisible()
    await preview.getByText('Provenance', { exact: true }).click()
    const previewPrompt = await extractionPrompt(preview)
    await preview.getByText('Source text', { exact: true }).click()
    await expect(preview.locator('pre:visible').filter({ hasText: /chart on the next/i })).toBeVisible()
    await preview.getByText(/^Figures \(/).click()
    await expect.poll(() => preview.getByRole('img').first().evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0)
    await saveTo(sourceArchive)
    await reviewed.check()
    await publish.click()
    await expect(preview).toBeHidden()

    writeFileSync(settings, '')
    await app.evaluate(({ BrowserWindow }, vault) =>
      BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'open-vault', vault), recipient)
    const openBook = page.getByRole('button', { name: 'Open distilled notes…' })
    await expect(page.locator('.run-item')).toHaveCount(0)

    await choose(sourceArchive)
    await openBook.click()
    await expect(page.getByRole('group', { name: 'Knowledge map notes' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open notes for Shared Attendance', exact: true })).toBeVisible()
    await page.getByText('Reading coverage', { exact: true }).click()
    await expect(page.locator('.book-reading-summary')).toContainText('No usable text on page 2.')
    await page.getByText('Provenance', { exact: true }).click()
    const provenance = page.locator('.book-provenance')
    await expect(provenance).toContainText('Extraction')
    await expect(provenance).toContainText(customFocus)
    expect(await extractionPrompt(provenance)).toEqual(previewPrompt)
    await exportButton.click()
    await expect(preview.getByLabel('Include custom reading focus')).not.toBeChecked()
    await expect(preview.getByRole('heading', { name: 'Notes and quotes' })).toBeVisible()
    await expect(preview.getByText(customFocus, { exact: true })).toHaveCount(0)
    await preview.getByText('Provenance', { exact: true }).click()
    expect(await extractionPrompt(preview)).toEqual(previewPrompt)
    await saveTo(reexportedArchive)
    await reviewed.check()
    await publish.click()
    await expect(preview).toBeHidden()

    const originalManifest = strFromU8(unzipSync(readFileSync(sourceArchive))['manifest.json'])
    const sharedAgain = unzipSync(readFileSync(reexportedArchive))
    const original = JSON.parse(originalManifest) as { provenance: BookProvenance }
    const reexported = JSON.parse(strFromU8(sharedAgain['manifest.json'])) as { provenance: BookProvenance }
    expect(reexported.provenance.focus).toEqual({ kind: 'custom' })
    expect(reexported.provenance.stages).toEqual(original.provenance.stages)
    expect(reexported.provenance.stages.find((stage) => stage.stage === 'extraction')?.template?.sha256)
      .toBe(previewPrompt.digest)
    for (const bytes of Object.values(sharedAgain)) expect(strFromU8(bytes)).not.toContain(customFocus)
    expect(await page.evaluate(() => window.nodebook.noteNames())).toEqual([])

    const [included] = await page.evaluate(() => window.nodebook.distillListRuns())
    await choose(excerptArchive)
    await openBook.click()
    await expect(page.locator('.run-item')).toHaveCount(2)
    const noteLabel = await page.evaluate(async (includedId) => {
      const run = (await window.nodebook.distillListRuns()).find((candidate) => candidate.id !== includedId)!
      const graph = await window.nodebook.distillGraph(run.id)
      for (const node of graph.nodes) {
        if (!node.path || node.kind === 'document') continue
        const note = await window.nodebook.distillReadNote(run.id, node.path)
        if (note?.content.includes('quote-only: true')) return node.label
      }
      return null
    }, included.id)
    expect(noteLabel).toBeTruthy()
    const canvas = page.getByRole('group', { name: 'Knowledge map notes' })
    const note = canvas.getByRole('button', { name: noteLabel!, exact: true })
    await expect(note).toBeVisible()
    await note.press('Enter')
    const excerpts = page.locator('.staged-note-sources')
    await expect(excerpts).toContainText('Excerpt only')
    await expect(excerpts.locator('.source-quote').first()).not.toHaveText('')
    await expect(excerpts.getByRole('button')).toHaveCount(0)

    await page.getByRole('button', { name: 'Open details' }).click()
    await expect(page.locator('.staged-note-rendered:visible')).toContainText('Source text was omitted.')
    const galleryImage = page.locator('.staged-note-rendered:visible img').first()
    await expect.poll(() => galleryImage.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  } finally {
    await closeElectron(app)
    rmSync(workspace, { recursive: true, force: true })
  }
})
