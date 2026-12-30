import { createServer } from 'node:http'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { closeElectron, expect, launchElectron, test } from './electron'

const MEASUREMENT = 'The bridge load test held 420 kilograms without buckling.'
const THRESHOLD = 'The bridge passes inspection when it holds at least 400 kilograms without buckling.'
const RESULT = 'Load test result'
const STANDARD = 'Bridge inspection standard'
const FIELD_NOTE = `# Inspection\r\n\r\n${MEASUREMENT}\r\n`

function modelReply(prompt: string): unknown {
  const chunks = [...prompt.matchAll(/\[chunk (\d+)[^\]]*\]\n([\s\S]*?)(?=\[chunk |$)/g)]
  function evidence(quote: string): { chunkId: number; quote: string }[] {
    const chunk = chunks.find((match) => match[2].includes(quote))
    return chunk ? [{ chunkId: Number(chunk[1]), quote }] : []
  }
  const measure = evidence(MEASUREMENT)
  const threshold = evidence(THRESHOLD)
  if (!measure.length || !threshold.length) return { items: [] }
  return { items: [
    { kind: 'claim', title: RESULT, summary: 'A measured 420 kg exceeds the 400 kg inspection threshold.',
      evidence: [...measure, ...threshold], links: [{ relation: 'supports', target: STANDARD }] },
    { kind: 'claim', title: STANDARD, summary: 'The bridge passes at 400 kg without buckling.',
      evidence: threshold, links: [] }
  ] }
}

test('reviews a vault run before sending, checks a cited relation, and explicitly merges', async () => {
  test.setTimeout(40_000)
  const sandbox = await mkdtemp(join(tmpdir(), 'nodebook-vault-distill-'))
  const vault = join(sandbox, 'bridge')
  const profile = join(sandbox, 'profile')
  const requests: string[] = []
  let holdNextReply = false
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part)
    const { messages } = JSON.parse(Buffer.concat(parts).toString()) as {
      messages: { role: string; content: string }[]
    }
    const prompt = messages.find((message) => message.role === 'user')?.content ?? ''
    requests.push(prompt)
    if (holdNextReply && prompt.includes(MEASUREMENT)) {
      holdNextReply = false
      return
    }
    const reply = prompt === 'ping' ? 'pong' : JSON.stringify(modelReply(prompt))
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`)
  })
  let app: ElectronApplication | undefined
  try {
    await Promise.all([mkdir(join(vault, 'Field'), { recursive: true }), mkdir(join(vault, 'Office'), { recursive: true }), mkdir(profile)])
    await Promise.all([
      writeFile(join(vault, 'Field', 'Inspection.md'), FIELD_NOTE),
      writeFile(join(vault, 'Office', 'Inspection.md'), `# Inspection\n\n${THRESHOLD}\n`)
    ])
    await new Promise<void>((ready, fail) => {
      server.once('error', fail)
      server.listen(0, '127.0.0.1', ready)
    })
    const address = server.address() as AddressInfo
    const destination = `http://127.0.0.1:${address.port}`
    await writeFile(join(profile, 'settings.toml'),
      `[talk.chat]\nprovider = "openai-compat"\nmodel = "fixture"\nbaseUrl = "${destination}/v1"\n`)
    const binary = process.env.NODEBOOK_SMOKE_BINARY
    app = await launchElectron({
      executablePath: binary,
      args: binary ? [] : [resolve(__dirname, '..')],
      env: { ...process.env, NODEBOOK_USER_DATA: profile, NODEBOOK_E2E: '1', NODEBOOK_E2E_LIVE_CHAT: '1' }
    })
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    }, vault)
    const page = await app.firstWindow()
    await page.evaluate(() => {
      ;(window as unknown as Record<string, unknown>).__NODEBOOK_FAKE_EMBED__ = true
    })
    await page.getByRole('button', { name: 'Open vault' }).click()
    const distill = page.getByRole('button', { name: 'Distill vault…', exact: true })
    const confirmation = page.getByRole('dialog').filter({ hasText: 'Send passages from 2 of 2 vault notes' })
    const prepare = async (): Promise<void> => {
      await distill.click()
      await page.getByRole('button', { name: 'Review reading plan' }).click()
      await expect(confirmation).toHaveAccessibleDescription(/Send passages from 2 of 2 vault notes/)
      await expect(confirmation).toContainText(destination)
      await expect(confirmation).toContainText('staged until you merge')
    }

    await prepare()
    await confirmation.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirmation).toHaveCount(0)
    expect(requests).toHaveLength(0)
    expect(await page.evaluate(() => window.nodebook.distillListRuns())).toEqual([])

    await prepare()
    holdNextReply = true
    await confirmation.getByRole('button', { name: 'Distill vault', exact: true }).click()
    const reads = (): string[] => requests.filter((prompt) => prompt.includes(MEASUREMENT))
    await expect.poll(() => reads().length).toBe(1)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    const paused = page.locator('.run-item').filter({ hasText: 'Vault · paused' })
    await paused.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect(page.getByText('Staged 2 notes from “Vault snapshot”.', { exact: false })).toBeVisible({ timeout: 12_000 })
    expect(reads()).toHaveLength(2)
    expect(reads()[1]).toContain(THRESHOLD)
    server.closeAllConnections()
    await new Promise<void>((closed) => server.close(() => closed()))
    expect(await page.evaluate(() => window.nodebook.noteNames())).not.toContain(RESULT)

    const staged = page.locator('.run-item').filter({ hasText: 'Vault · 2 notes' })
    const runId = (await staged.getAttribute('data-run-id'))!
    const row = page.locator(`.run-item[data-run-id=${JSON.stringify(runId)}]`)
    const graph = await page.evaluate((id) => window.nodebook.distillGraph(id), runId)
    const result = graph.nodes.find((node) => node.label === RESULT)
    const standard = graph.nodes.find((node) => node.label === STANDARD)
    expect(result && standard).toBeTruthy()
    expect(graph.edges).toContainEqual(expect.objectContaining({
      source: result!.id, target: standard!.id, relation: 'supports'
    }))

    await page.locator('.graph-close:visible').click()
    await row.getByRole('button', { name: /^Open notes for / }).click()
    await page.getByRole('button', { name: 'Export notes…' }).click()
    const exportDialog = page.getByRole('dialog', { name: 'Export distilled notes' })
    const includeSource = exportDialog.getByRole('checkbox', { name: 'Include source text' })
    await expect(includeSource).not.toBeChecked()
    await includeSource.check()
    await expect(exportDialog).toContainText('including passages outside the reading sample')
    await exportDialog.getByRole('button', { name: 'Cancel' }).click()
    await page.locator('.graph-canvas:visible').getByRole('button', { name: RESULT, exact: true }).press('Enter')
    const cites = page.locator('.staged-note-sources .source-cite')
    const measure = cites.filter({ hasText: MEASUREMENT })
    const threshold = cites.filter({ hasText: THRESHOLD })
    await measure.click()
    await expect(page.locator('.staged-note-title')).toContainText('Field/Inspection.md')
    await expect(page.locator('.staged-note-body:visible')).toContainText('Verified original note')
    await expect(page.locator('.staged-source mark')).toHaveText(MEASUREMENT)
    await page.locator('.staged-note-back-note').click()

    await writeFile(join(vault, 'Field', 'Inspection.md'), '# Inspection\n\nThe measurement was withdrawn.\n')
    await rename(join(vault, 'Office', 'Inspection.md'), join(vault, 'Office', 'Renamed.md'))
    for (const [cite, quote] of [[measure, MEASUREMENT], [threshold, THRESHOLD]] as const) {
      await cite.click()
      await expect(page.locator('.staged-note-body:visible')).toContainText('Saved vault snapshot')
      await expect(page.locator('.staged-source mark')).toHaveText(quote)
      await page.locator('.staged-note-back-note').click()
    }

    await page.locator('.staged-note-back').click()
    await page.getByRole('button', { name: 'Merge notes…' }).click()
    const merge = page.locator('.merge-dialog')
    await expect(merge).toContainText('including passages outside the reading sample')
    await merge.getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(row).toContainText('Vault · merged')
    const note = page.locator('.tree-file').getByText(RESULT, { exact: true })
    await writeFile(join(vault, 'Field', 'Inspection.md'), FIELD_NOTE)
    await note.click()
    await page.locator('.backlinks .source-cite').filter({ hasText: MEASUREMENT }).click()
    await expect(page.locator('.cm-content')).toContainText(MEASUREMENT)
    await expect(page.locator('.cm-selectionBackground').first()).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(MEASUREMENT)
    await page.getByRole('button', { name: `Back to ${RESULT}` }).click()
    await page.locator('.backlinks .source-cite').filter({ hasText: THRESHOLD }).click()
    await expect(page.getByRole('dialog').getByText('Saved vault snapshot.', { exact: false })).toBeVisible()
    await expect(page.locator('.staged-source mark')).toHaveText(THRESHOLD)
  } finally {
    try {
      if (app) await closeElectron(app)
    } finally {
      server.closeAllConnections()
      await new Promise<void>((closed) => server.close(() => closed()))
      await rm(sandbox, { recursive: true, force: true })
    }
  }
})
