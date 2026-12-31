import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join, resolve, sep } from 'path'

const projectRoot = resolve(__dirname, '..')
const fixtureVault = join(__dirname, 'fixtures', 'vault')

let app: ElectronApplication
let page: Page
let vaultDir: string

test.beforeAll(async () => {
  // Copy the fixture vault to a temp dir so debounced saves never mutate the
  // committed fixtures. Exclude `.nodebook/`: a stale index copied in would mix
  // fixture-path triples with the temp vault's, doubling backlinks/search rows.
  vaultDir = mkdtempSync(join(tmpdir(), 'nodebook-e2e-'))
  cpSync(fixtureVault, vaultDir, {
    recursive: true,
    filter: (src) => !src.split(sep).includes('.nodebook')
  })

  // Launch the built app (package.json "main" -> out/main/index.js), with the
  // config dir routed to a throwaway temp folder so the test never touches the
  // real user settings.
  const userDataDir = mkdtempSync(join(tmpdir(), 'nodebook-e2e-userdata-'))
  app = await launchElectron({
    args: [projectRoot],
    env: { ...process.env, NODEBOOK_USER_DATA: userDataDir, NODEBOOK_E2E: '1' }
  })

  // Stub the native folder picker so it returns our temp vault — Playwright
  // can't drive OS dialogs, and this keeps production code untouched.
  await app.evaluate(async ({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vaultDir)

  // Stub shell.openExternal so the link test records URLs instead of launching
  // a real browser.
  await app.evaluate(async ({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = (async (u: string) => {
      g.__opened.push(u)
    }) as typeof shell.openExternal
  })

  page = await app.firstWindow()
  await page.waitForSelector('.open-btn')
})

test.afterAll(async () => {
  await closeElectron(app)
})

test('opens a vault and lists its markdown recursively', async () => {
  await page.getByRole('button', { name: 'Open vault' }).click()
  await expect(page.locator('.tree-file')).toHaveCount(4)
  await expect(page.locator('.tree-folder', { hasText: 'projects' })).toBeVisible()
  await expect(page.locator('.tree-file', { hasText: 'Roadmap' })).toBeVisible()
})

test('renders wikilinks as pills in the opened note', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  await expect(page.locator('.cm-wikilink')).toHaveCount(2)
  await expect(page.locator('.cm-wikilink', { hasText: 'Graph Model' })).toBeVisible()
})

test('clicking a markdown link opens it in the system browser', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  await page.locator('.cm-md-link', { hasText: 'example' }).click()
  const opened = await app.evaluate(
    () => (globalThis as unknown as { __opened: string[] }).__opened
  )
  expect(opened).toContain('https://example.com')
})

test('fenced code blocks render in a monospace font', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  const fontFamily = await page.evaluate(
    () => getComputedStyle(document.querySelector('.cm-code-block') as Element).fontFamily
  )
  expect(fontFamily.toLowerCase()).toContain('mono')
})

test('`[[` shows autocomplete sourced from the vault', async () => {
  // Click into the editor, jump to the end, and open a wikilink.
  await page.locator('.cm-content').click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await page.keyboard.type('[[')

  const popup = page.locator('.cm-tooltip-autocomplete')
  await expect(popup).toBeVisible()
  await expect(popup.locator('li')).toHaveCount(4)

  await page.keyboard.press('Escape')
})

test('clicking a pill navigates to that note', async () => {
  await page.locator('.cm-wikilink', { hasText: 'Graph Model' }).first().click()
  await expect(page.locator('.tree-file.active')).toHaveText('Graph Model')
  await expect(page.locator('.cm-content')).toContainText('Notes link to each other')
})

test('the backlinks panel lists linking notes and navigates', async () => {
  // We are on Graph Model.md (from the previous test); welcome.md and
  // projects/Roadmap.md both link to it.
  const panel = page.locator('.backlinks')
  await expect(panel.getByRole('heading', { name: 'Backlinks', exact: true })).toBeVisible()
  await expect(panel.locator('.backlinks-item', { hasText: 'welcome' })).toBeVisible()
  await expect(panel.locator('.backlinks-item', { hasText: 'Roadmap' })).toBeVisible()

  await panel.locator('.backlinks-item', { hasText: 'welcome' }).click()
  await expect(page.locator('.tree-file.active')).toHaveText('welcome')
})

test('the index resolves backlinks with their relation', async () => {
  const links = await page.evaluate(() => window.nodebook.backlinks('Graph Model'))
  const sources = links.map((l) => l.source_file)
  expect(sources.some((s) => s.endsWith('welcome.md'))).toBe(true)
  expect(sources.some((s) => s.endsWith('Roadmap.md'))).toBe(true)
  expect(links.every((l) => l.relation === 'links_to')).toBe(true)
})

test('the panel surfaces outbound links/properties and they navigate', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  const panel = page.locator('.backlinks')
  // welcome links out to [[Graph Model]] and [[projects/Roadmap]].
  await expect(panel.getByRole('heading', { name: /Linked notes|Links & properties/ })).toBeVisible()
  await expect(panel.locator('.outbound-item', { hasText: 'Graph Model' })).toBeVisible()
  // A target that resolves to a note is navigable.
  await panel.locator('.outbound-item.is-link', { hasText: 'Graph Model' }).click()
  await expect(page.locator('.tree-file.active')).toHaveText('Graph Model')
})

test('full-text search finds a note by its content', async () => {
  const hits = await page.evaluate(() => window.nodebook.search('claim'))
  expect(hits).toHaveLength(1)
  expect(hits[0].path).toMatch(/welcome\.md$/)
})

test('chokidar re-indexes a file created outside the app', async () => {
  writeFileSync(join(vaultDir, 'External.md'), '# External\n\nlinks [[Graph Model]] word zebra\n')

  // Poll until the watcher has picked it up (awaitWriteFinish + fs latency).
  await expect
    .poll(async () => (await page.evaluate(() => window.nodebook.search('zebra'))).length, {
      timeout: 5000
    })
    .toBe(1)

  const links = await page.evaluate(() => window.nodebook.backlinks('Graph Model'))
  expect(links.some((l) => l.source_file.endsWith('External.md'))).toBe(true)
})

test('a note deleted and soon back stays in search, under the name it came back with', async () => {
  const words = '# Quick\n\nword quagga\n'
  const found = async (): Promise<string[]> =>
    (await page.evaluate(() => window.nodebook.search('quagga'))).map((hit) => basename(hit.path))

  // Chokidar reports a deletion 100 ms after it sees it. Keep the main process
  // busy over that moment, as a merge does, so the file is back when the report
  // comes. False when the computer was too slow for that.
  const deleteAndReturn = (from: string, to: string): Promise<boolean> =>
    app.evaluate(async (_electron, { from, to, words }) => {
      const { rmSync, writeFileSync } = process.getBuiltinModule('fs')
      rmSync(from)
      const deleted = performance.now()
      await new Promise((done) => setTimeout(done, 40))
      const inTime = performance.now() - deleted < 90
      while (performance.now() - deleted < 200) { /* busy */ }
      writeFileSync(to, words)
      return inTime
    }, { from: join(vaultDir, from), to: join(vaultDir, to), words })

  writeFileSync(join(vaultDir, 'Quick.md'), words)
  await expect.poll(found).toEqual(['Quick.md'])

  // Look at every change of the index until the note has been read again.
  await page.evaluate(() => {
    const seen: number[] = []
    const stop = window.nodebook.onIndexChanged(() => {
      void window.nodebook.search('quagga').then((hits) => seen.push(hits.length))
    })
    Object.assign(window, { seen, stop })
  })
  const seen = (): Promise<number[]> => page.evaluate(() => (window as unknown as { seen: number[] }).seen.splice(0))
  let inTime = false
  for (let tries = 0; tries < 5 && !inTime; tries++) {
    await seen()
    inTime = await deleteAndReturn('Quick.md', 'Quick.md')
    await page.waitForTimeout(500)
  }
  expect(inTime).toBe(true)
  const counts = await seen()
  await page.evaluate(() => (window as unknown as { stop: () => void }).stop())
  expect(counts.length).toBeGreaterThan(0)
  expect(counts.every((count) => count === 1), `notes found: ${counts}`).toBe(true)

  // Deleted again at once: chokidar was still waiting to report its return, and
  // then reports neither.
  await deleteAndReturn('Quick.md', 'Quick.md')
  await page.waitForTimeout(50)
  rmSync(join(vaultDir, 'Quick.md'))
  await expect.poll(found).toEqual([])
  await expect(page.locator('.tree-file', { hasText: 'Quick' })).toHaveCount(0)
  writeFileSync(join(vaultDir, 'Quick.md'), words)
  await expect.poll(found).toEqual(['Quick.md'])

  // macOS and Windows still find `Quick.md` when only `quick.md` is there.
  await deleteAndReturn('Quick.md', 'quick.md')
  await expect.poll(found).toContain('quick.md')
  expect(await found()).toEqual(['quick.md'])

  rmSync(join(vaultDir, 'quick.md'))
  await expect.poll(found).toEqual([])
})

test('a rename outside the app that changes only capitals leaves only the new name', async () => {
  // Every place that names the note: search, the map, a link and the sidebar.
  const places = (): Promise<unknown> => page.evaluate(async (vault) => {
    const inVault = (path: string): string => path.split(`${vault}/`)[1]
    return {
      search: (await window.nodebook.search('okapi')).map((hit) => inVault(hit.path)),
      map: (await window.nodebook.graph()).nodes.map((node) => inVault(node.id)).filter((path) => /okapi/i.test(path)),
      links: (await window.nodebook.backlinks('Forest')).map((link) => inVault(link.source_file)),
      sidebar: [...document.querySelectorAll('.tree-folder, .tree-file')]
        .map((row) => row.textContent!.replace('▾', '').trim()).filter((name) => /okapi|animals/i.test(name))
    }
  }, basename(vaultDir))
  const onlyAt = (path: string, sidebar: string[]): Promise<void> =>
    expect.poll(places).toEqual({ search: [path], map: [path], links: [path], sidebar })
  const rename = (from: string, to: string): void => renameSync(join(vaultDir, from), join(vaultDir, to))

  writeFileSync(join(vaultDir, 'Okapi.md'), 'An okapi lives in the [[Forest]].\n')
  await onlyAt('Okapi.md', ['Okapi'])
  rename('Okapi.md', 'okapi.md')
  await onlyAt('okapi.md', ['okapi'])
  // Chokidar still knows both names. After an edit it reports a change of each.
  writeFileSync(join(vaultDir, 'okapi.md'), 'An okapi hides in the [[Forest]].\n')
  await expect.poll(async () => (await page.evaluate(() => window.nodebook.search('hides'))).length).toBe(1)
  rename('okapi.md', 'Okapi.md')
  await onlyAt('Okapi.md', ['Okapi'])
  rmSync(join(vaultDir, 'Okapi.md'))
  await expect.poll(places).toEqual({ search: [], map: [], links: [], sidebar: [] })
})

test('a folder renamed outside the app only in capitals keeps its notes once, under the new name', async () => {
  const found = async (): Promise<string[]> =>
    (await page.evaluate(() => window.nodebook.search('tapir'))).map((hit) => hit.path.split(`${basename(vaultDir)}/`)[1]).sort()
  mkdirSync(join(vaultDir, 'Animals'))
  for (const name of ['One.md', 'Two.md']) writeFileSync(join(vaultDir, 'Animals', name), 'A tapir.\n')
  await expect.poll(found).toEqual(['Animals/One.md', 'Animals/Two.md'])

  renameSync(join(vaultDir, 'Animals'), join(vaultDir, 'animals'))
  await expect.poll(found).toEqual(['animals/One.md', 'animals/Two.md'])
  await expect(page.locator('.tree-folder', { hasText: /animals/i })).toHaveText(/animals/)

  rmSync(join(vaultDir, 'animals'), { recursive: true })
  await expect.poll(found).toEqual([])
  await expect(page.locator('.tree-folder', { hasText: /animals/i })).toHaveCount(0)
})

test('the sidebar search box finds a note and opens it', async () => {
  await page.locator('.search-box').fill('claim') // only welcome.md contains "claim"
  await expect(page.locator('.search-results li')).toHaveCount(1)
  await expect(page.locator('.search-result-title')).toHaveText('Welcome to Nodebook')

  await page.locator('.search-hit').first().click()
  await expect(page.locator('.cm-content')).toContainText('claim')

  await page.locator('.search-box').fill('') // restore the file tree
  await expect(page.locator('.file-tree')).toBeVisible()
})

test('a .map.md renders as a collapsible tree, not the text editor', async () => {
  await page.locator('.tree-file', { hasText: 'Vault.map' }).click()
  await expect(page.locator('.map-view')).toBeVisible()
  await expect(page.locator('.cm-editor')).toHaveCount(0) // editor is not shown for maps
  await expect(page.locator('.map-title')).toHaveText('Vault Map')

  // Two top-level nodes; one edge from the ## Edges section.
  await expect(page.locator('.map-view > .map-tree > .map-node')).toHaveCount(2)
  await expect(page.locator('.map-edge')).toHaveCount(1)

  // Collapsing the first node hides its child.
  const first = page.locator('.map-view > .map-tree > .map-node').first()
  await expect(first.locator('.map-node-label', { hasText: 'welcome' })).toBeVisible()
  await first.locator('.map-node-toggle').first().click()
  await expect(first.locator('.map-node-label', { hasText: 'welcome' })).toHaveCount(0)

  // Clicking a node link opens that note back in the editor.
  await page.locator('.map-link', { hasText: 'projects/Roadmap' }).click()
  await expect(page.locator('.tree-file.active')).toHaveText('Roadmap')
  await expect(page.locator('.cm-editor')).toBeVisible()
})

test('right-click → New note creates the file and opens it', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click({ button: 'right' })
  await expect(page.locator('.context-menu')).toBeVisible()
  await page.locator('.context-menu-item', { hasText: 'New note' }).click()

  await page.locator('.modal-input').fill('Fresh Note')
  await page.locator('.modal-btn-primary').click()

  await expect(page.locator('.tree-file', { hasText: 'Fresh Note' })).toBeVisible()
  await expect(page.locator('.tree-file.active')).toHaveText('Fresh Note')
  await expect(page.locator('.cm-content')).toContainText('Fresh Note') // the `# Fresh Note` template
})

test('right-click → New folder creates an (empty) folder visible in the tree', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'New folder' }).click()
  await page.locator('.modal-input').fill('Inbox')
  await page.locator('.modal-btn-primary').click()

  await expect(page.locator('.tree-folder', { hasText: 'Inbox' })).toBeVisible()
})

test('search results show a highlighted matching snippet', async () => {
  await page.locator('.search-box').fill('claim') // only welcome.md
  await expect(page.locator('.search-result-snippet')).toBeVisible()
  await expect(page.locator('.search-result-snippet mark')).toBeVisible()
  await page.locator('.search-box').fill('')
})

test('right-click → Rename renames a file (input pre-filled)', async () => {
  // make a throwaway note to rename
  await page.locator('.tree-file', { hasText: 'welcome' }).click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'New note' }).click()
  await page.locator('.modal-input').fill('ToRename')
  await page.locator('.modal-btn-primary').click()
  await expect(page.locator('.tree-file', { hasText: 'ToRename' })).toBeVisible()

  await page.locator('.tree-file', { hasText: 'ToRename' }).click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename' }).click()
  await expect(page.locator('.modal-input')).toHaveValue('ToRename')
  await page.locator('.modal-input').fill('Renamed')
  await page.locator('.modal-btn-primary').click()

  await expect(page.locator('.tree-file', { hasText: 'Renamed' })).toBeVisible()
  await expect(page.locator('.tree-file', { hasText: 'ToRename' })).toHaveCount(0)
})

test('right-click → Delete moves the file to the Trash after confirm', async () => {
  await page.locator('.tree-file', { hasText: 'Renamed' }).click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Delete' }).click()
  await expect(page.locator('.modal-message')).toContainText('Trash')
  await page.locator('.modal-btn-danger').click()

  await expect(page.locator('.tree-file', { hasText: 'Renamed' })).toHaveCount(0)
})

test('autosave is off by default: file stays dirty until ⌘S', async () => {
  await page.locator('.tree-file', { hasText: 'Graph Model' }).click()
  await page.locator('.cm-content').click()
  await page.keyboard.type(' edited')

  // Dirty indicator shows, and stays — no delay-autosave.
  await expect(page.locator('.tree-file.active .tree-dirty')).toBeVisible()
  await page.waitForTimeout(600)
  await expect(page.locator('.tree-file.active .tree-dirty')).toBeVisible()

  // ⌘S saves and clears the indicator.
  await page.keyboard.press(`${MOD}+s`)
  await expect(page.locator('.tree-file.active .tree-dirty')).toHaveCount(0)
})

test('autosave-on-switch flushes the edit when you leave the file', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  await page.locator('.cm-content').click()
  await page.keyboard.press(`${MOD}+ArrowDown`) // doc end
  await page.keyboard.type('\nSWITCHSAVE')

  // Leaving welcome flushes it (autosaveOnSwitch is on by default); coming back
  // shows the persisted edit.
  await page.locator('.tree-file', { hasText: 'Graph Model' }).click()
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  await expect(page.locator('.cm-content')).toContainText('SWITCHSAVE')
})

async function switchMode(label: string): Promise<void> {
  await page.locator('.status-select-mode .status-btn').click()
  await page.locator('.status-select-mode .status-menu-item', { hasText: label }).click()
}

test('three view modes: Code (raw), Live (default), Reading (read-only) — switch via status bar', async () => {
  // Pin the theme so the highlight-color assertion below is deterministic.
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  await expect.poll(bg).toBe('#1e1e22')

  // Default is Live: pills render and the editor is editable.
  await expect(page.locator('.status-select-mode .status-btn')).toContainText('Live preview')
  await expect(page.locator('.cm-wikilink')).toHaveCount(2)
  await expect(page.locator('.cm-content')).toHaveAttribute('contenteditable', 'true')

  // Code: raw markdown (pills gone, heading '#' visible), still editable.
  await switchMode('Code')
  await expect(page.locator('.status-select-mode .status-btn')).toContainText('Code')
  await expect(page.locator('.cm-wikilink')).toHaveCount(0)
  await expect(page.locator('.cm-content')).toContainText('[[Graph Model]]')
  await expect(page.locator('.cm-content')).toContainText('# Welcome')
  await expect(page.locator('.cm-content')).toHaveAttribute('contenteditable', 'true')

  // Code mode is genuinely syntax-highlighted: the heading line renders colored
  // <span>s — the heading text in the theme heading color (dark = #7aa2f7).
  const headingColors = await page.evaluate(() => {
    const line = [...document.querySelectorAll('.cm-content .cm-line')].find((l) =>
      l.textContent?.includes('Welcome to Nodebook')
    )
    return [...(line?.querySelectorAll('span') ?? [])].map((s) => getComputedStyle(s).color)
  })
  expect(headingColors).toContain('rgb(122, 162, 247)')

  // The ```js fenced block gets real language highlighting once lang-javascript
  // lazy-loads: `const` turns the keyword color (#bb9af7 = rgb(187, 154, 247)).
  const constColor = (): Promise<string | null> =>
    page.evaluate(() => {
      const el = [...document.querySelectorAll('.cm-content .cm-line span')].find(
        (s) => s.textContent === 'const'
      )
      return el ? getComputedStyle(el).color : null
    })
  await expect.poll(constColor, { timeout: 9000 }).toBe('rgb(187, 154, 247)')

  // Reading: styled, pills back, heading '#' hidden ("no formatting symbols"),
  // and read-only.
  await switchMode('Reading')
  await expect(page.locator('.cm-wikilink')).toHaveCount(2)
  await expect(page.locator('.cm-content')).not.toContainText('# Welcome')
  await expect(page.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')

  // A wikilink still navigates in Reading mode.
  await page.locator('.cm-wikilink', { hasText: 'Graph Model' }).first().click()
  await expect(page.locator('.tree-file.active')).toHaveText('Graph Model')

  // Back to Live to keep editing (mode persists across files, so reset it here).
  await switchMode('Live preview')
  await expect(page.locator('.cm-content')).toHaveAttribute('contenteditable', 'true')
})

const opened = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)
const clearOpened = (): Promise<void> =>
  app.evaluate(() => {
    ;(globalThis as unknown as { __opened: string[] }).__opened = []
  })

test('Code mode: ⌘/Ctrl-click follows links (bracket AND bare URL), plain click does not', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  await switchMode('Code')
  const mod = MOD === 'Meta' ? 'Meta' : 'Control'

  // A markdown link and a bare GFM-autolinked URL behave identically.
  const mdLink = page.locator('.cm-source-link', { hasText: 'example' }).first()
  const bareUrl = page.locator('.cm-source-link', { hasText: 'pritunl' }).first()

  // Plain click just places the cursor — neither navigates.
  await clearOpened()
  await mdLink.click()
  await bareUrl.click()
  expect(await opened()).toHaveLength(0)

  // ⌘/Ctrl-click follows each via the system browser.
  await clearOpened()
  await mdLink.click({ modifiers: [mod] })
  await bareUrl.click({ modifiers: [mod] })
  const urls = await opened()
  expect(urls).toContain('https://example.com')
  expect(urls).toContain('https://docs.pritunl.com/kb/vpn')

  // Affordance is honest: the underline/pointer only appears while ⌘/Ctrl held.
  await expect(page.locator('.cm-editor')).not.toHaveClass(/cm-mod-held/)
  await page.keyboard.down(mod)
  await expect(page.locator('.cm-editor')).toHaveClass(/cm-mod-held/)
  await page.keyboard.up(mod)
  await expect(page.locator('.cm-editor')).not.toHaveClass(/cm-mod-held/)

  await switchMode('Live preview')
})

async function switchTheme(label: string): Promise<void> {
  await page.locator('.status-select-theme .status-btn').click()
  await page.locator('.status-select-theme .status-menu-item', { hasText: label }).click()
}

test('theme selector (status bar) switches the whole-app theme', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()

  await switchTheme('Light')
  await expect.poll(bg).toBe('#ffffff')
  await expect(page.locator('.status-select-theme .status-btn')).toContainText('Light')

  await switchTheme('Dark')
  await expect.poll(bg).toBe('#1e1e22')

  // Restore followSystem so the later settings tests start from the default.
  await switchTheme('System')
})

test('theme dropdown renders its options (not a blank panel) in editor and map', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()

  // Editor view: the popup shows all three choices, visibly.
  await page.locator('.status-select-theme .status-btn').click()
  const menu = page.locator('.status-select-theme .status-menu')
  await expect(menu).toBeVisible()
  await expect(menu.locator('.status-menu-item')).toHaveCount(3)
  await expect(menu.getByText('System', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  // Map view (the selector lives in the graph's status slot): same popup, visible.
  await page.locator('.status-btn.graph-open-btn').click()
  await expect(page.locator('.graph-view')).toBeVisible()
  await page.locator('.status-select-theme .status-btn').click()
  const mapMenu = page.locator('.status-select-theme .status-menu')
  await expect(mapMenu).toBeVisible()
  await expect(mapMenu.locator('.status-menu-item')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await page.locator('.graph-close').click()
  await expect(page.locator('.graph-view')).toHaveCount(0)
})

test('Export PDF writes a .pdf file', async () => {
  const pdfPath = join(tmpdir(), 'nodebook-e2e-export.pdf')
  await app.evaluate(async ({ dialog }, p) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
  }, pdfPath)

  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  // Drive the File ▸ Export PDF menu command (no toolbar button anymore).
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'export-pdf')
  })

  await expect.poll(() => existsSync(pdfPath), { timeout: 5000 }).toBe(true)
})

const bg = (): Promise<string> =>
  page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'))
const fontSizeVar = (): Promise<string> =>
  page.evaluate(() => document.documentElement.style.getPropertyValue('--editor-font-size'))

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

async function rewriteSettings(toml: string): Promise<void> {
  await page.locator('.cm-content').click()
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.type(toml)
  await page.keyboard.press(`${MOD}+s`) // autosave is off by default; save explicitly
}

test('settings open as a TOML editor and the whole app recolors per theme', async () => {
  // followSystem is on by default; force OS dark → the "dark" theme.
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(bg, { timeout: 3000 }).toBe('#1e1e22')

  await page.locator('.settings-btn').click()
  await page.getByRole('button', { name: 'Edit the file' }).click()
  await expect(page.locator('.cm-content')).toContainText('followSystem')
  await expect(page.locator('.backlinks')).toHaveCount(0) // panel hidden while settings open

  // Explicit theme (followSystem off): the app chrome var recolors, not just
  // the editor — and font size applies live.
  await rewriteSettings('[editor]\nfontSize = 18\n[theme]\nfollowSystem = false\nname = "dracula"\n')
  await expect.poll(bg, { timeout: 3000 }).toBe('#282a36') // dracula bg
  expect(await fontSizeVar()).toBe('18px')
})

test('followSystem flips the theme live when the OS appearance changes', async () => {
  await rewriteSettings(
    '[theme]\nfollowSystem = true\ndark = "nord"\nlight = "solarized-light"\n'
  )
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(bg, { timeout: 3000 }).toBe('#2e3440') // nord

  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(bg, { timeout: 3000 }).toBe('#fdf6e3') // solarized-light
})

test('Settings: saving broken TOML shows an inline error and keeps the previous settings', async () => {
  await rewriteSettings('[editor]\nfontSize = 19\n')
  await expect.poll(fontSizeVar, { timeout: 3000 }).toBe('19px')

  // Break the file (unclosed table header): saved, but flagged — and the live
  // settings do NOT snap to factory defaults (fontSize stays 19, not 15).
  await rewriteSettings('[editor\nfontSize = 23\n')
  await expect(page.locator('.settings-error')).toBeVisible()
  expect(await fontSizeVar()).toBe('19px')

  // Fixing the file clears the banner and applies the new value.
  await rewriteSettings('[editor]\nfontSize = 16\n')
  await expect(page.locator('.settings-error')).toHaveCount(0)
  await expect.poll(fontSizeVar, { timeout: 3000 }).toBe('16px')
})

test('Settings: "Reset to defaults" restores the factory file', async () => {
  // Make a non-default change and save it.
  await rewriteSettings('[editor]\nfontSize = 22\n')
  await expect.poll(fontSizeVar, { timeout: 3000 }).toBe('22px')

  // Reset → confirm → both the live settings and the editor text revert.
  await page.locator('.settings-reset').click()
  await page.locator('.modal-btn-danger').click()
  await expect.poll(fontSizeVar, { timeout: 3000 }).toBe('15px')
  await expect(page.locator('.cm-content')).toContainText('defaultMode') // shipped default
})

test('an external edit to a clean open note reloads the editor', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  await expect(page.locator('.cm-content')).toContainText('Welcome')

  writeFileSync(join(vaultDir, 'welcome.md'), '# Welcome to Nodebook\n\nEXTERNALEDIT\n')

  // The watcher notifies the renderer, which reloads the clean buffer.
  await expect(page.locator('.cm-content')).toContainText('EXTERNALEDIT', { timeout: 5000 })
})

test('saving a dirty note after an external edit surfaces a conflict', async () => {
  await page.locator('.tree-file', { hasText: 'Graph Model' }).click()
  await page.locator('.cm-content').click()
  await page.keyboard.type('LOCALEDIT ')
  await expect(page.locator('.tree-file.active .tree-dirty')).toBeVisible()

  // The file changes on disk under the dirty buffer.
  writeFileSync(join(vaultDir, 'Graph Model.md'), '# Graph Model\n\nDISKEDIT\n')

  // ⌘S is refused (mtime mismatch) and the conflict dialog appears...
  await page.keyboard.press(`${MOD}+s`)
  await expect(page.locator('.modal-message')).toContainText('changed on disk')
  await expect(page.locator('.tree-file.active .tree-dirty')).toBeVisible() // still dirty

  // ...and Overwrite force-saves the buffer.
  await page.locator('.modal-btn-danger').click()
  await expect(page.locator('.tree-file.active .tree-dirty')).toHaveCount(0)
  await expect(page.locator('.cm-content')).toContainText('LOCALEDIT')
})

test('Help menu opens the Markdown reference (read-only) and closes', async () => {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'help')
  })
  await expect(page.locator('.settings-title')).toHaveText(/Help/)
  await expect(page.locator('.cm-content')).toContainText('CommonMark')
  await expect(page.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')

  await page.locator('.settings-reset', { hasText: 'Close' }).click()
  await expect(page.locator('.settings-title')).toHaveCount(0)
})

test('a note with two kinds of line endings keeps each of them', async () => {
  const path = join(vaultDir, 'Mixed.md')
  writeFileSync(path, '# Mixed\r\n\r\nFirst\nSecond\r\nThird\nLast')
  await page.locator('.tree-file', { hasText: 'Mixed' }).click()
  await page.locator('.cm-line', { hasText: 'Second' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => readFileSync(path, 'utf8')).toBe('# Mixed\r\n\r\nFirst\nSecond!\r\nThird\nLast')
})

test('editing a note made on Windows changes only the edited line', async () => {
  const path = join(vaultDir, 'Windows.md')
  const original = '---\r\nstatus: draft\r\n---\r\n# Windows\r\n\r\nFirst\r\nLast'
  writeFileSync(path, original)
  await page.locator('.tree-file', { hasText: 'Windows' }).click()
  await page.locator('.cm-content').click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await page.keyboard.type('!')
  await page.keyboard.press('Enter')
  await page.keyboard.type('New')
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => readFileSync(path, 'utf8')).toBe(`${original}!\r\nNew`)
  await expect(page.locator('.tree-file.active .tree-dirty')).toHaveCount(0)

  // Undoing back to the saved text is no change, so nothing is left to save.
  await page.keyboard.type('x')
  await expect(page.locator('.tree-file.active .tree-dirty')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(page.locator('.tree-file.active .tree-dirty')).toHaveCount(0)
})
