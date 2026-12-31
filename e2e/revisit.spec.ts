import { test, expect, launchElectron, expectElectronExit } from './electron'
import { passageText } from './passage'
import type { ElectronApplication, Page } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// Go > Revisit Notes brings back older notes. The answers are kept in the notes.
let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

async function launch(notes: Record<string, string>, settings = ''): Promise<void> {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'nodebook-revisit-')))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  writeFileSync(join(profile, 'settings.toml'), settings)
  for (const [path, content] of Object.entries(notes)) write(path, content)
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: profile }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
  await page.clock.setFixedTime(new Date(2026, 11, 30, 9))
  await choose(vault)
  await openVault()
}

/** The next file dialog gives this path. */
const choose = (path: string): Promise<void> => app.evaluate(({ dialog }, path) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
}, path)

async function openVault(): Promise<void> {
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
  await expect(page.locator('.tree-file').first()).toBeVisible()
}

test.afterEach(async () => {
  if (app && !closed) {
    expectElectronExit(app)
    const exited = app.waitForEvent('close')
    await app.evaluate(({ app }) => setImmediate(() => app.exit())).catch(() => {})
    await exited
  }
  rmSync(work, { recursive: true, force: true })
})

const command = (...cmds: string[]): Promise<void> => app.evaluate(({ BrowserWindow }, cmds) => {
  for (const cmd of cmds) BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd)
}, cmds)
const read = (path: string): string => readFileSync(join(vault, path), 'utf8')
const editor = () => page.locator('.note-content .cm-content')
const activeNote = () => page.locator('.tree-file.active .tree-name')
const entries = () => page.locator('.revisit-list li')
const titles = () => page.locator('.revisit-title')
const answer = (label: string, title: string) => page.getByRole('button', { name: `${label}: ${title}`, exact: true })

/** Every note was last changed in June. */
function write(path: string, content: string): void {
  const file = join(vault, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  const june = new Date(2026, 5, 10)
  utimesSync(file, june, june)
}

const DUE = '---\r\ntags: [a,  "b"] # mine\r\nrevisited: 2026-11-03\r\nrevisit: 2026-12-03 # soon\r\n---\r\n# Due\r\n\r\nWords to read again.\r\n'
const NOTES = {
  'Due.md': DUE,
  'Engine.md': '# Engine\n\nSee [[Loom]].\n',
  'Loom.md': '# Loom\n\nCards and thread.\n',
  'Later.md': '---\nrevisited: 2026-12-01\nrevisit: 2027-01-30\n---\n# Later\n',
  'Plan.map.md': '# Plan\n- one\n'
}

test('the start screen says when a note is due, and answers go into the note', async () => {
  await launch(NOTES)
  await page.getByRole('button', { name: 'Some notes are due for another look' }).click()
  await expect(page.getByRole('heading', { name: 'Revisit notes' })).toBeFocused()
  await expect(titles()).toHaveText(['Due', 'Loom', 'Engine'])
  await expect(entries().nth(0)).toContainText('due since 3 December')
  await expect(entries().nth(0)).toContainText('Words to read again.')
  await expect(entries().nth(1)).toContainText('1 note links here')
  await expect(entries().nth(2)).toContainText('not changed since June')

  await answer('Still useful', 'Due').click()
  await expect(titles()).toHaveText(['Loom', 'Engine'])
  // The last gap was 30 days, so the next is 60.
  expect(read('Due.md')).toBe(DUE.replace('2026-11-03', '2026-12-30').replace('2026-12-03', '2027-02-28'))
  await expect(page.getByRole('heading', { name: 'Revisit notes' })).toBeFocused()

  await answer('Not any more', 'Loom').click()
  await expect(titles()).toHaveText(['Engine'])
  expect(read('Loom.md')).toBe('---\nrevisited: 2026-12-30\nrevisit: never\n---\n' + NOTES['Loom.md'])
  expect(read('Engine.md')).toBe(NOTES['Engine.md'])

  // Nothing is due now, so the start screen is quiet.
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('.empty')).toHaveText('Select a note')

  // The files hold the answers: a new index gives the same list.
  await page.getByRole('textbox', { name: 'Search notes' }).fill('revisit::')
  await expect(page.locator('.search-results .search-result-title')).toHaveText(['Due', 'Later', 'Loom'])
  rmSync(join(vault, '.nodebook'), { recursive: true, force: true })
  await page.reload()
  await openVault()
  await command('revisit')
  await expect(titles()).toHaveText(['Engine'])

  await page.clock.setFixedTime(new Date(2027, 1, 28, 9))
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await command('revisit')
  await expect(titles()).toHaveText(['Later', 'Due', 'Engine'])
})

test('a note opened from the page leads back to it, and shows its new header', async () => {
  await launch(NOTES)
  await command('revisit')
  await titles().filter({ hasText: 'Engine' }).click()
  await expect(activeNote()).toHaveText('Engine')
  await editor().click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await page.keyboard.type('Unsaved words.')
  await page.getByRole('button', { name: '← Back to Revisit' }).click()
  // It was changed today, so it is no longer an old note. Loom still is.
  await expect(titles()).toHaveText(['Due', 'Loom'])
  expect(read('Engine.md')).toContain('Unsaved words.')

  await titles().filter({ hasText: 'Loom' }).click()
  await expect(activeNote()).toHaveText('Loom')
  await command('revisit')
  await answer('Still useful', 'Loom').click()
  await expect(titles()).toHaveText(['Due'])
  // Back leaves the page for the note under it.
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(activeNote()).toHaveText('Loom')
  await expect(editor()).toContainText('revisit: 2027-01-29')
  await expect(page.getByRole('button', { name: '← Back to Revisit' })).toHaveCount(0)
  const panel = page.getByRole('complementary', { name: 'Note connections' })
  await expect(panel.getByRole('button', { name: 'revisit', exact: true })).toBeVisible()
  await expect(panel.getByRole('button', { name: '2027-01-29', exact: true })).toBeVisible()
})

test('a note that cannot take an answer is left alone, and the page says so', async () => {
  const broken = '---\nrevisit:\n  - 2026-01-01\n  - never\n---\n# Broken\n'
  await launch({ 'Broken.md': broken })
  await command('revisit')
  await answer('Still useful', 'Broken').click()
  await expect(page.getByText("Couldn't write your answer")).toBeVisible()
  expect(read('Broken.md')).toBe(broken)
  await expect(titles()).toHaveText(['Broken'])
})

test('an answer never goes into a text the reader was not shown', async () => {
  await launch({ 'A.md': '# Apples\n\nRed.\n', 'B.md': '# Pears\n\nGreen.\n' })
  await command('revisit')
  await expect(titles()).toHaveCount(2)
  // Another program replaces the note, and the answer comes before the list follows.
  await app.evaluate(({ BrowserWindow }) => {
    const send = BrowserWindow.getAllWindows()[0].webContents
    const real = send.send.bind(send)
    send.send = (channel: string, ...args: unknown[]) => { if (channel === 'menu:command') real(channel, ...args) }
  })
  write('A.md', '# Oranges\n\nRound.\n')
  await answer('Not any more', await titles().nth(0).textContent() ?? '').click()
  await expect(page.getByText('It changed since this list was made')).toBeVisible()
  expect(read('A.md')).toBe('# Oranges\n\nRound.\n')
})

test('the list follows the date at midnight', async () => {
  await launch({ 'Later.md': '---\nrevisit: 2026-12-31\n---\n# Later\n\nWords.\n' })
  await page.clock.install({ time: new Date(2026, 11, 30, 23, 59, 30) })
  await page.reload()
  await openVault()
  await command('revisit')
  await expect(page.getByText('Nothing to revisit today.')).toBeVisible()
  await page.clock.runFor(61_000)
  await expect(titles()).toHaveText(['Later'])
})

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const HEADER = '---\nrevisited: 2026-12-30\nrevisit: 2027-01-29\n---\n'
const dueButton = () => page.getByRole('group', { name: 'Editor controls' }).getByRole('button', { name: 'Notes to revisit' })
const notice = () => page.locator('.app-notices').getByRole('status')
const dayIs = (...day: [number, number, number]) => page.clock.setFixedTime(new Date(...day, 9))

async function open(name: string): Promise<void> {
  await page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}$`) }).click()
  await expect(activeNote()).toHaveText(name)
}
/** Type in the ⌘K box. */
async function type(text: string): Promise<void> {
  await command('find-note')
  const box = page.getByRole('combobox')
  await expect(box).toBeFocused()
  await box.fill(text)
}
async function view(name: string): Promise<void> {
  await page.getByRole('button', { name: /^View:/ }).click()
  await page.getByRole('menuitemradio', { name }).click()
}

test('the open note gets a day as an edit, which keeps unsaved text and the place and can be undone', async () => {
  const lines = Array.from({ length: 300 }, (_, i) => `Line ${i}.`).join('\r\n\r\n')
  await launch({ 'Long.md': `# Long\r\n\r\n${lines}\r\n`, 'Plan.map.md': '# Plan\n- one\n', 'Old.MAP.md': '# Old\n' })
  await open('Long')
  await page.locator('.note-content .cm-scroller').evaluate((el) => { el.scrollTop = 2000 })
  const line = page.locator('.cm-line', { hasText: /^Line 5\d\.$/ }).first()
  await line.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Unsaved')
  const typed = page.locator('.cm-line', { hasText: 'Unsaved' })
  // Its place in the editor: the notice moves the whole editor down.
  const top = async (): Promise<number> =>
    (await typed.boundingBox())!.y - (await page.locator('.note-content .cm-scroller').boundingBox())!.y
  const before = await top()

  // From the box that lists commands, where the editor loses the keyboard for a moment.
  await type('revisit this')
  await page.keyboard.press('Enter')
  await expect(notice()).toContainText('“Long” comes back on 29 January 2027.')
  await expect.poll(async () => Math.abs(await top() - before)).toBeLessThan(3)
  expect(read('Long.md')).not.toContain('revisit')
  await page.keyboard.type(' words')
  await expect(typed).toContainText('Unsaved words')
  await page.keyboard.press(`${mod}+s`)
  const marked = HEADER.replaceAll('\n', '\r\n')
  await expect.poll(() => read('Long.md')).toContain('Unsaved words')
  expect(read('Long.md').startsWith(`${marked}# Long\r\n`)).toBe(true)
  expect(read('Long.md').replace(/\r\n/g, '')).not.toContain('\n')

  // A second time says the same day, and changes nothing.
  const saved = read('Long.md')
  await command('revisit-this')
  await expect(notice()).toContainText('“Long” already comes back on 29 January 2027.')
  await page.keyboard.press(`${mod}+s`)
  expect(read('Long.md')).toBe(saved)

  // Undo takes back the words, then both dates at once.
  await page.keyboard.press(`${mod}+z`)
  await page.keyboard.press(`${mod}+z`)
  await page.keyboard.press(`${mod}+s`)
  await expect.poll(() => read('Long.md')).not.toContain('revisit')
  expect(read('Long.md').startsWith('# Long\r\n')).toBe(true)
  expect(read('Long.md')).toContain(' Unsaved\r\n')

  // An outline has no header to put a day in.
  for (const outline of ['Plan.map', 'Old.MAP']) {
    await open(outline)
    await type('revisit')
    await expect(page.getByRole('option', { name: 'Revisit Notes' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Revisit This Note Later' })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
})

test('Reading view takes the day too, and a header that cannot be changed stays', async () => {
  const broken = '---\ntitle: a: b\n---\n# Broken\n'
  await launch({ 'Ada.md': '# Ada\n\nWords.\n', 'Broken.md': broken })
  await open('Ada')
  await view('Reading')
  await command('revisit-this')
  await expect(notice()).toContainText('“Ada” comes back on 29 January 2027.')
  await command('save')
  await expect.poll(() => read('Ada.md')).toBe(`${HEADER}# Ada\n\nWords.\n`)
  await open('Broken')
  await command('revisit-this')
  await expect(page.getByRole('alert')).toContainText('cannot safely change the block of properties at the top of “Broken”')
  await command('save')
  expect(read('Broken.md')).toBe(broken)
})

test('the status bar shows when notes are due, and stops, without a restart', async () => {
  await launch({ 'Ada.md': '# Ada\n\nWords.\n', 'Later.md': '---\nrevisited: 2026-12-01\nrevisit: 2026-12-31\n---\n# Later\n\nWords.\n' })
  await page.clock.install({ time: new Date(2026, 11, 30, 23, 59, 30) })
  await page.reload()
  await openVault()
  await open('Ada')
  await page.clock.runFor(1000)
  await expect(dueButton()).toHaveCount(0)
  await page.clock.runFor(60_000)
  await expect(dueButton()).toBeVisible()

  await dueButton().click()
  await expect(titles()).toHaveText(['Later', 'Ada'])
  await answer('Still useful', 'Later').click()
  await expect(titles()).toHaveText(['Ada'])
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(activeNote()).toHaveText('Ada')
  await expect(dueButton()).toHaveCount(0)

  // A date that the reader writes by hand counts when it is saved.
  await editor().click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
  await page.keyboard.type('---\nrevisit: 2026-12-31\n---\n')
  await page.keyboard.press(`${mod}+s`)
  await expect(dueButton()).toBeVisible()
  await command('revisit-this')
  await page.keyboard.press(`${mod}+s`)
  await expect(dueButton()).toHaveCount(0)
})

/** A distilled book that another reader shared, with its text. */
function sharedBook(): Uint8Array {
  const quote = 'Exact evidence'
  const source = `First: ${quote}.\n\nSecond: ${quote} again.`
  const start = source.lastIndexOf(quote)
  const files: Record<string, Uint8Array> = {
    'book.json': strToU8(JSON.stringify({ figures: [], notes: [
      { id: 'n1', title: 'Northern details', kind: 'claim', links: [], members: [], citations: [{ quote, where: 'Page 2', span: [start, start + quote.length] }] },
      { id: 'n2', title: 'Southern details', kind: 'concept', links: [], members: [], citations: [] }
    ] })),
    'notes/n1.md': strToU8('A linked observation.'),
    'notes/n2.md': strToU8('An independent observation.'),
    'source.md': strToU8(source)
  }
  const checksums = Object.fromEntries(Object.entries(files).map(([name, bytes]) =>
    [name, createHash('sha256').update(bytes).digest('hex')]))
  files['manifest.json'] = strToU8(JSON.stringify({
    format: 'nodebook.distilled-book', version: 1, title: 'Atlas', checksums,
    provenance: {
      reading: { mode: 'full', plannedSteps: 1, failedSteps: 0, missingTextPages: 0, plannedCoverage: 1, achievedCoverage: 1 },
      stages: [], windowWeight: 600
    }
  }))
  return zipSync(files)
}

test('a merged book adds nothing by itself, and its marked notes and source come back', async () => {
  await launch({ 'Ada.md': '# Ada\n\nWords.\n' })
  const book = join(work, 'atlas.nbbook')
  writeFileSync(book, sharedBook())
  await choose(book)
  await page.getByRole('button', { name: 'Open distilled notes…' }).click()
  await page.getByRole('button', { name: 'Merge notes…' }).click()
  await page.locator('.modal-btn-danger').click()
  await expect(page.locator('.distill-merged-banner')).toBeVisible()
  const folder = join('Distilled', readdirSync(join(vault, 'Distilled'))[0])
  const claim = join(folder, 'Northern details.md')
  const source = join('Sources', 'Atlas.md')
  for (const path of [claim, source]) expect(existsSync(join(vault, path))).toBe(true)

  // More than a year on, its notes are old, and still not suggested.
  await dayIs(2028, 5, 1)
  await command('revisit')
  await expect(titles()).toHaveText(['Ada'])
  await dayIs(2026, 11, 30)

  for (const name of ['Northern details', 'Atlas']) {
    await type(name)
    await page.keyboard.press('Enter')
    await expect(activeNote()).toHaveText(name)
    await command('revisit-this')
    await expect(notice()).toContainText(`“${name}” comes back on 29 January 2027.`)
    await command('save')
  }
  await expect.poll(() => read(claim)).toContain('revisit: 2027-01-29\n---\n')
  await expect.poll(() => read(source)).toContain('revisit: 2027-01-29\n---\n')
  await expect(dueButton()).toHaveCount(0)

  await dayIs(2027, 0, 29)
  await command('revisit')
  await expect(titles()).toHaveText(['Northern details', 'Atlas', 'Ada'])
  await titles().filter({ hasText: 'Northern details' }).click()
  await expect(dueButton()).toBeVisible()

  // The quote is twice in the source, and the dates moved both. It still opens the cited one.
  await page.locator('.sources button.source-cite').click()
  await expect(activeNote()).toHaveText('Atlas')
  await expect.poll(() => passageText(page)).toBe('Exact evidence')
  await expect(page.locator('.cm-line:has(.cm-passage)')).toContainText('Second: Exact evidence again.')
})
