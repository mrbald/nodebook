import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { closeElectron, expect, launchElectron, test } from './electron'
import { passageText } from './passage'
import { checkVaultRoot } from '../src/main/paths'
import { publishResearch } from '../src/main/research/publish'
import {
  RESEARCH_CANCELLED, RESEARCH_MAX_BRANCHES, RESEARCH_MAX_BROAD_CALLS, RESEARCH_MAX_SOURCES,
  RESEARCH_MAX_SOURCES_PER_BRANCH, RESEARCH_MODEL, type ResearchCoverage, type ResearchPreview, type ResearchRequest
} from '../src/shared/research'

test('reviews research scope and evidence, then saves through the normal reader navigation', async () => {
  test.setTimeout(35_000)
  const sandbox = await realpath(await mkdtemp(join(tmpdir(), 'nodebook-research-')))
  const vault = join(sandbox, 'vault')
  const secondVault = join(sandbox, 'second-vault')
  const profile = join(sandbox, 'profile')
  const topic = 'Rail station opening dates'
  const records = [
    { branch: 'Opening', title: 'Railway records', url: 'https://rail.example/records/Station_(1901)',
      quote: 'The station opened on 19 May 1901.', claim: 'The station opened in May 1901.' },
    { branch: 'Construction', title: 'Contractor log', url: 'https://rail.example/records/construction',
      quote: 'Construction finished on 20 April 1901.', claim: 'Construction finished in April 1901.' }
  ]
  const [source, construction] = records
  const uncited = { title: 'Timetable scan', url: 'https://rail.example/records/timetable', quote: 'No dates are legible.' }
  const pages = [...records, uncited]
  const { quote } = source
  const aspect = 'Milestone dates'
  const extraQuote = 'The city paid for the platform.'
  const uncovered = 'First passenger service'
  const gap = 'The date of the first passenger service is unresolved.'
  const scope = 'Municipal records'
  const archive = Array.from({ length: 40 }, (_, i) => `Archive ${i + 1}`)
  const coverage: ResearchCoverage = { covered: records.map(record => record.branch), uncovered: [uncovered], deferred: [] }
  const sources = pages.map(({ title, url, quote }, index) => {
    const passage = index === 1 ? `${quote}\r\n${extraQuote}` : quote
    const raw = Buffer.from(`${title}\r\n\r\n${passage}\r\n`)
    return { title, url, requestedUrl: url, raw, text: raw.toString().replaceAll('\r\n', '\n').trim(),
      capturedAt: '2026-11-29T12:00:00Z', mime: 'text/plain', encoding: 'utf-8',
      contentType: 'text/plain', sha256: createHash('sha256').update(raw).digest('hex') }
  })
  const verifiedFindings = [
    ...records.map(({ branch, claim, quote }, sourceIndex) => ({ branch, aspect, claim, quote, sourceIndex })),
    { branch: construction.branch, aspect: 'Funding', claim: 'The platform was publicly funded.', quote: extraQuote, sourceIndex: 1 }
  ].map(({ branch, aspect, claim, quote, sourceIndex }) => {
    const start = sources[sourceIndex].text.indexOf(quote)
    return { branch, aspect, claim, sourceIndex, quote, start, end: start + quote.length }
  })
  const result = { sources, findings: verifiedFindings, gaps: [gap], coverage }
  const draft = 'Keep this local draft.'
  let app: ElectronApplication | undefined
  try {
    await Promise.all([mkdir(vault), mkdir(secondVault), mkdir(profile)])
    await mkdir(join(vault, 'Research'))
    await Promise.all([
      ...archive.map(async name => {
        const folder = join(vault, 'Research', name)
        await mkdir(folder)
        await writeFile(join(folder, 'Index.md'), `# ${name}\n`)
      }),
      writeFile(join(vault, 'Research', 'Previous.md'), '# Previous\n'),
      writeFile(join(vault, 'Draft.md'), '# Draft\n'),
      writeFile(join(profile, 'settings.toml'), '[editor]\nautosaveOnSwitch = false\n')
    ])
    const binary = process.env.NODEBOOK_SMOKE_BINARY
    app = await launchElectron({
      executablePath: binary,
      args: binary ? [] : [resolve(__dirname, '..')],
      env: { ...process.env, NODEBOOK_USER_DATA: profile, NODEBOOK_E2E: '1' }
    })
    const page = await app.firstWindow({ timeout: 5_000 })
    await app.evaluate(({ dialog, ipcMain }, fixture) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture.vault] })
      const requests: ResearchRequest[] = []
      let rejectRun: ((reason: Error) => void) | undefined
      const opened: string[] = []
      const state = { requests, cancelled: 0, saveId: '', opened }
      let finishSave: ((path: string) => void) | undefined
      ipcMain.on('test:research:state', (event) => { event.returnValue = state })
      ipcMain.on('test:research:published', (_event, path: string) => finishSave?.(path))
      ipcMain.removeHandler('research:run')
      ipcMain.handle('research:run', (event, id: string, request: ResearchRequest, dir: string) => {
        if (dir !== fixture.vault) throw new Error('Wrong vault')
        requests.push(request)
        if (requests.length !== 2) {
          return new Promise<ResearchPreview>((_resolve, reject) => { rejectRun = reject })
        }
        event.sender.send('research:progress', id, { phase: 'capturing', done: 1, total: 1 })
        return { ...fixture.preview, topic: request.topic, id }
      })
      ipcMain.removeHandler('research:cancel')
      ipcMain.handle('research:cancel', () => {
        state.cancelled += 1
        rejectRun?.(new Error(fixture.cancelled))
      })
      ipcMain.removeHandler('research:discard')
      ipcMain.handle('research:discard', () => {})
      ipcMain.removeHandler('research:save')
      ipcMain.handle('research:save', (_event, id: string) => {
        state.saveId = id
        return new Promise<string>((resolve) => { finishSave = resolve })
      })
      ipcMain.removeHandler('shell:openExternal')
      ipcMain.handle('shell:openExternal', (_event, url: string) => { opened.push(url) })
    }, {
      vault, cancelled: RESEARCH_CANCELLED,
      preview: {
        sources: pages.map(({ title, url }) => ({ title, url })), findings: verifiedFindings,
        gaps: [gap], coverage
      }
    })

    const state = () => app!.evaluate(({ ipcMain }) => {
      // Read the test-owned state without involving the application preload.
      const event: { returnValue?: unknown } = {}
      ipcMain.emit('test:research:state', event)
      return event.returnValue as { requests: ResearchRequest[]; cancelled: number; saveId: string; opened: string[] }
    })
    await page.getByRole('button', { name: 'Open vault' }).click()
    const researchFolder = page.locator('.tree-folder').filter({ hasText: /^▾?▸?Research$/ })
    await researchFolder.click()
    await expect(researchFolder).toHaveAttribute('aria-expanded', 'false')
    await page.locator('.tree-file').getByText('Draft', { exact: true }).click()
    const editor = page.locator('.cm-content')
    await editor.click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
    await page.keyboard.insertText(draft)
    await expect(page.locator('.tree-file.active .tree-dirty')).toBeVisible()
    const launcher = page.getByRole('button', { name: 'Research a topic…' })
    await launcher.click()
    const request = page.getByRole('dialog', { name: 'Research a topic' })
    await request.getByLabel('Topic', { exact: true }).fill(topic)
    await expect(request).toContainText(`OpenAI (${RESEARCH_MODEL})`)
    await expect(request).toContainText('Up to two Codex calls')
    await expect(request).toContainText(`${RESEARCH_MAX_SOURCES} public source pages`)
    await expect(request).toContainText(vault + '/Research/')
    expect((await state()).requests).toHaveLength(0)

    await request.getByRole('button', { name: 'Start research' }).click()
    await expect(page.getByText('Discovering candidate sources…')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel research' }).click()
    await expect(request.getByText('Research cancelled.')).toBeVisible()
    expect((await state()).requests).toEqual([{ topic, branchMode: 'decide', scope: '' }])
    expect((await state()).cancelled).toBe(1)

    await request.getByRole('radio', { name: /Cover every path/ }).check()
    await expect(request).toContainText(`${RESEARCH_MAX_BRANCHES} branches`)
    await expect(request).toContainText(`${RESEARCH_MAX_SOURCES_PER_BRANCH} public pages per branch`)
    await expect(request).toContainText(`${RESEARCH_MAX_BROAD_CALLS} Codex calls`)
    await request.getByLabel('Scope (optional)').fill(scope)
    await request.getByRole('button', { name: 'Start research' }).click()
    const findings = page.getByRole('dialog', { name: topic })
    await expect(findings).toContainText('3 findings from 3 captured sources.')
    await expect(findings).toContainText('Evidence for 2 of 3 planned branches.')
    await expect(findings.getByText(quote)).toBeVisible()
    await expect(findings.getByText(gap)).toBeVisible()
    await expect(findings.getByRole('heading', { name: 'Saved without a cited passage' })).toBeVisible()
    await expect(findings.getByRole('link', { name: uncited.title })).toHaveAttribute('href', uncited.url)
    await expect(findings.getByRole('region', { name: 'Partial research' })).toContainText(uncovered)
    const branchFilter = findings.getByLabel('Filter by branch')
    await branchFilter.selectOption({ label: construction.branch })
    await expect(findings.getByText(construction.quote)).toBeVisible()
    await expect(findings.getByText(extraQuote)).toBeVisible()
    await expect(findings.getByText(quote)).toHaveCount(0)
    await findings.getByLabel('Compare by question').selectOption({ label: aspect })
    await expect(findings.getByText(quote)).toBeVisible()
    await expect(findings.getByText(construction.quote)).toBeVisible()
    await expect(findings.getByText(extraQuote)).toHaveCount(0)
    const link = findings.getByRole('link', { name: source.title })
    await expect(link).toHaveAttribute('href', source.url)
    await link.click()
    await expect.poll(async () => (await state()).opened).toEqual([source.url])
    expect((await state()).requests[1]).toEqual({ topic, branchMode: 'all', scope })
    expect((await readdir(join(vault, 'Research'))).sort()).toEqual([...archive, 'Previous.md'].sort())

    await findings.getByRole('button', { name: 'Save partial research' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await expect(findings.getByText(quote)).toBeVisible()
    await expect(editor).toContainText(draft)
    expect((await state()).saveId).toBe('')

    await findings.getByLabel('Research next').selectOption({ label: uncovered })
    await findings.getByRole('button', { name: 'Save and explore branch' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(async () => (await state()).saveId).not.toBe('')
    const saved = await state()
    const path = publishResearch(vault, checkVaultRoot(vault), saved.saveId, saved.requests[1], result)
    await app.evaluate(({ ipcMain }, publishedPath) => {
      ipcMain.emit('test:research:published', {}, publishedPath)
    }, path)
    await expect(request.getByLabel('Topic', { exact: true })).toHaveValue(topic)
    await expect(request.getByLabel('Scope (optional)')).toHaveValue(scope)
    const followUp = request.getByLabel('Follow-up branch', { exact: true })
    await expect(followUp).toHaveValue(uncovered)
    await expect(request.getByRole('radio', { name: /Use this path/ })).toBeChecked()
    expect((await state()).requests).toHaveLength(2)
    const refined = 'Earliest scheduled passenger service'
    await followUp.fill(refined)
    await request.getByRole('button', { name: 'Start research' }).click()
    await expect.poll(async () => (await state()).requests[2]).toEqual({ topic, branchMode: 'choose', scope, branch: refined })
    await expect(researchFolder).toHaveAttribute('aria-expanded', 'true')
    const activeRow = page.locator('.file-tree .tree-file.active')
    await expect(activeRow).toContainText('Overview')
    await expect(activeRow).toBeInViewport({ ratio: 1 })
    await expect(activeRow).not.toBeFocused()
    await expect(editor).toContainText('Branches without cited findings')
    await expect(editor).toContainText(uncovered)
    await expect(editor).toContainText(gap)
    expect(await readFile(join(vault, 'Draft.md'), 'utf8')).toContain(draft)
    expect(await readFile(join(dirname(path), '.sources', '1.bin'))).toEqual(sources[0].raw)

    await researchFolder.click()
    await expect(researchFolder).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.tree-file.active')).toHaveCount(0)
    const branchLink = editor.locator('.cm-wikilink', { hasText: 'Branch 1' })
    await expect(branchLink).toBeVisible()
    await branchLink.click()
    await expect(researchFolder).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.tree-file.active')).toContainText('Branch 1')
    await page.locator('.tree-file').getByText('Overview', { exact: true }).click()
    const topicFolder = page.locator('.tree-folder').filter({ hasText: topic })
    await topicFolder.click()
    await expect(topicFolder).toHaveAttribute('aria-expanded', 'false')
    const comparisonLink = editor.locator('.cm-wikilink', { hasText: 'Compare 1' })
    await expect(comparisonLink).toBeVisible()
    await comparisonLink.click()
    await expect(topicFolder).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.tree-file.active')).toContainText('Compare 1')
    await expect(editor).toContainText(source.claim)
    await expect(editor).toContainText(construction.claim)

    const findingLink = editor.locator('.cm-wikilink', { hasText: 'Finding 1' })
    await expect(findingLink).toBeVisible()
    await findingLink.click()
    await expect(page.locator('.tree-file.active')).toContainText('Finding 1')
    const cite = page.locator('.source-cite').filter({ hasText: quote })
    await expect(cite).toBeVisible()
    await cite.click()
    await expect(page.locator('.tree-file.active')).toContainText('Source 1 - Railway records')
    await expect.poll(() => passageText(page)).toBe(quote)
    const liveWebsite = editor.locator('.cm-md-link', { hasText: 'Open source website' })
    await expect(liveWebsite).toBeVisible()
    await liveWebsite.click()
    await expect.poll(async () => (await state()).opened).toEqual([source.url, source.url])
    await page.locator('.status-select-mode .status-btn').click()
    await page.locator('.status-select-mode .status-menu-item', { hasText: 'Code' }).click()
    const codeWebsite = editor.locator('.cm-source-link', { hasText: 'Open source website' })
    await expect(codeWebsite).toBeVisible()
    await codeWebsite.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] })
    await expect.poll(async () => (await state()).opened).toEqual([source.url, source.url, source.url])

    await expect(page.getByRole('button', { name: 'Cancel research' })).toBeVisible()
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    }, secondVault)
    await page.getByRole('button', { name: 'Open vault' }).click()
    await expect(page.getByText('second-vault', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Cancel research' })).toHaveCount(0)
    await expect(findings).toHaveCount(0)
    await expect.poll(async () => (await state()).cancelled).toBe(2)
    expect(await readdir(secondVault)).not.toContain('Research')
  } finally {
    try {
      await closeElectron(app)
    } finally {
      await rm(sandbox, { recursive: true, force: true })
    }
  }
})

test('keeps the draft on screen when the saved overview cannot be opened', async () => {
  test.setTimeout(20_000)
  const sandbox = await realpath(await mkdtemp(join(tmpdir(), 'nodebook-research-draft-')))
  const vault = join(sandbox, 'vault')
  const profile = join(sandbox, 'profile')
  const draft = 'Keep this local draft.'
  let app: ElectronApplication | undefined
  try {
    await Promise.all([mkdir(vault), mkdir(profile)])
    await writeFile(join(vault, 'Draft.md'), '# Draft\n')
    await writeFile(join(profile, 'settings.toml'), '[editor]\nautosaveOnSwitch = false\n')
    app = await launchElectron({
      args: [resolve(__dirname, '..')],
      env: { ...process.env, NODEBOOK_USER_DATA: profile, NODEBOOK_E2E: '1' }
    })
    const page = await app.firstWindow({ timeout: 5_000 })
    await app.evaluate(({ dialog, ipcMain }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
      ipcMain.removeHandler('research:run')
      ipcMain.handle('research:run', (_event, id: string, request: ResearchRequest) => ({
        id, topic: request.topic, gaps: [], sources: [{ title: 'Records', url: 'https://rail.example/records' }],
        findings: [{ branch: 'Opening', aspect: 'Date', claim: 'It opened.', quote: 'It opened.', sourceIndex: 0, start: 0, end: 10 }]
      }))
      ipcMain.removeHandler('research:save')
      ipcMain.handle('research:save', () => `${dir}/Research/Missing/Overview.md`)
    }, vault)
    await page.getByRole('button', { name: 'Open vault' }).click()
    await page.locator('.tree-file').getByText('Draft', { exact: true }).click()
    const editor = page.locator('.cm-content')
    await editor.click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
    await page.keyboard.insertText(draft)
    await page.getByRole('button', { name: 'Research a topic…' }).click()
    await page.getByRole('dialog').getByLabel('Topic', { exact: true }).fill('Station')
    await page.getByRole('button', { name: 'Start research' }).click()
    await page.getByRole('dialog', { name: 'Station' }).getByRole('button', { name: 'Save notes' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Discard', exact: true }).click()

    await expect(page.locator('.error-banner')).toContainText('the overview could not be opened')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(editor).toContainText(draft)
    await expect(page.locator('.tree-file.active .tree-dirty')).toBeVisible()
    expect(await readFile(join(vault, 'Draft.md'), 'utf8')).toBe('# Draft\n')
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
    await expect(page.locator('.tree-file.active .tree-dirty')).toHaveCount(0)
    expect(await readFile(join(vault, 'Draft.md'), 'utf8')).toContain(draft)
  } finally {
    try {
      await closeElectron(app)
    } finally {
      await rm(sandbox, { recursive: true, force: true })
    }
  }
})
