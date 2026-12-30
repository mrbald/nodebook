import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import type { PortableBook } from '../src/shared/bookExchange'
import { test, expect, launchElectron, closeElectron } from './electron'

const quote = 'Exact evidence'
const source = `😀 First occurrence: ${quote}.\n\nSecond location: ${quote} has context.`

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

function portableBook(title: string, includeSource = false): Uint8Array {
  // A 3-by-2 blue PNG with only pixel chunks.
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAE0lEQVQImWM0Tpv5nwEKmBiQAAAyggI1y8vfzgAAAABJRU5ErkJggg==', 'base64')
  const imageId = sha256(image)
  const start = Array.from(source.slice(0, source.lastIndexOf(quote))).length
  const span: [number, number] = [start, start + quote.length]
  const book: PortableBook = {
    title,
    provenance: {
      reading: {
        mode: 'full', plannedSteps: 1, failedSteps: 0, missingTextPages: 0,
        plannedCoverage: 1, achievedCoverage: 1
      },
      stages: [], windowWeight: 600
    },
    figures: [{ id: imageId, ext: 'png', label: 'Color sample', location: 'Page 2' }],
    notes: [
      { id: 'n1', title: 'Northern details', kind: 'concept', links: [{ relation: 'about', target: 'n2' }],
        members: [], citations: [{ quote, where: 'Page 2', ...(includeSource ? { span } : {}) }] },
      { id: 'n2', title: 'Southern details', kind: 'concept', links: [], members: [], citations: [] },
      { id: 'n3', title: 'North theme', kind: 'theme', links: [], members: ['n1'], citations: [] },
      { id: 'n4', title: 'South theme', kind: 'theme', links: [], members: ['n2'], citations: [] }
    ],
    bodies: { n1: 'A linked observation.', n2: 'An independent observation.', n3: '', n4: '' }
  }
  const payload: Record<string, Uint8Array> = {
    'book.json': strToU8(JSON.stringify({ notes: book.notes, figures: book.figures })),
    [`figures/${imageId}.png`]: image
  }
  for (const [id, body] of Object.entries(book.bodies)) payload[`notes/${id}.md`] = strToU8(body)
  if (includeSource) payload['source.md'] = strToU8(source)
  const checksums = Object.fromEntries(Object.entries(payload).map(([name, bytes]) => [name, sha256(bytes)]))
  payload['manifest.json'] = strToU8(JSON.stringify({
    format: 'nodebook.distilled-book', version: 1, title: book.title, provenance: book.provenance, checksums
  }))
  return zipSync(payload)
}

test('opens themes and gallery offline, then highlights the exact portable source position', async () => {
  test.setTimeout(35_000)
  const workspace = mkdtempSync(join(tmpdir(), 'nodebook-book-roundtrip-'))
  const vault = join(workspace, 'recipient')
  const profile = join(workspace, 'profile')
  mkdirSync(vault)
  mkdirSync(profile)
  writeFileSync(join(profile, 'settings.toml'), '[distill]\nthemeOverviewThreshold = 1\n')
  const excerpts = join(workspace, 'excerpt.nbbook')
  const full = join(workspace, 'source.nbbook')
  writeFileSync(excerpts, portableBook('Excerpt atlas'))
  writeFileSync(full, portableBook('Source atlas', true))

  const binary = process.env.NODEBOOK_SMOKE_BINARY
  const app = await launchElectron({
    executablePath: binary,
    args: binary ? [] : [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_USER_DATA: profile, NODEBOOK_E2E: '1' }
  })
  try {
    const page = await app.firstWindow()
    const choose = (path: string): Promise<void> => app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] })
    }, path)
    await choose(vault)
    await page.getByRole('button', { name: 'Open vault', exact: true }).click()
    const openBook = page.getByRole('button', { name: 'Open distilled notes…' })
    const overview = page.getByRole('region', { name: 'Overview', exact: true })
    const theme = overview.getByRole('button', { name: /^North theme/ })

    await choose(excerpts)
    await openBook.click()
    await expect(overview.getByRole('heading', { name: 'Excerpt atlas' })).toBeVisible()
    await expect(overview).toContainText('2 themes · 2 notes')
    await theme.click()
    await expect(overview.getByRole('button', { name: 'Northern details' })).toBeVisible()
    await overview.getByRole('button', { name: '1 pair with South theme' }).click()
    const pairs = page.getByRole('region', { name: 'Linked note pairs' })
    await expect(pairs.getByRole('button', { name: 'Northern details' })).toBeVisible()
    await expect(pairs.getByRole('button', { name: 'Southern details' })).toBeVisible()
    await page.getByRole('button', { name: 'Open details' }).click()
    const gallery = page.locator('.staged-note-rendered:visible')
    await expect(gallery).toContainText('Source text was omitted.')
    await expect.poll(() => gallery.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(3)

    await choose(full)
    await openBook.click()
    await expect(overview.getByRole('heading', { name: 'Source atlas' })).toBeVisible()
    await theme.click()
    await overview.getByRole('button', { name: 'Northern details' }).click()
    await page.locator('.staged-note-sources:visible').getByRole('button', { name: /Page 2/ }).click()
    const passage = page.locator('.staged-source:visible')
    await expect(passage.locator('mark')).toHaveText(quote)
    await expect(passage).toContainText(`Second location: ${quote} has context.`)
    await expect(passage.locator('mark').evaluate(mark => mark.previousSibling?.textContent)).resolves.toContain('Second location: ')
    await expect(page.getByText('The passage moved.')).toHaveCount(0)
    expect(await page.evaluate(() => window.nodebook.noteNames())).toEqual([])
  } finally {
    await closeElectron(app)
    rmSync(workspace, { recursive: true, force: true })
  }
})
