import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const LONG = `# Long\n\nSee [[Short]].\n\n${Array.from({ length: 300 }, (_, i) => `Line ${i}.`).join('\n\n')}\n`

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

async function launch(notes: Record<string, string>): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-around-'))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  for (const [path, content] of Object.entries(notes)) write(path, content)
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: profile }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
  await openVault(vault)
}

async function openVault(dir: string): Promise<void> {
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, dir)
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
  await expect(page.locator('.tree-file').first()).toBeVisible()
}

test.afterEach(async () => {
  // A failed assertion can leave a dialog open, which would block a normal close.
  if (app && !closed) {
    expectElectronExit(app)
    const exited = app.waitForEvent('close')
    await app.evaluate(({ app }) => setImmediate(() => app.exit())).catch(() => {})
    await exited
  }
  rmSync(work, { recursive: true, force: true })
})

function write(path: string, content: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true })
  writeFileSync(join(vault, path), content)
}
const note = (name: string) => page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}$`) })
const editor = () => page.locator('.note-content .cm-content')
const activeNote = () => page.locator('.tree-file.active .tree-name')
const box = () => page.getByRole('dialog', { name: 'Find a note or command' })
const field = () => box().getByRole('combobox')
const rows = () => box().locator('.quick-open-title')
const chosen = () => box().getByRole('option', { selected: true }).locator('.quick-open-title')
const back = () => page.getByRole('button', { name: 'Back', exact: true })
const forward = () => page.getByRole('button', { name: 'Forward', exact: true })
const scrollTop = () => page.locator('.note-content .cm-scroller').evaluate((el) => el.scrollTop)

/** The first line of text in view, and its distance from the top. The scroll
 *  offset alone can differ for the same view, since CodeMirror estimates the
 *  height of lines it has not drawn. */
const topLine = (): Promise<{ text: string; y: number }> => page.locator('.note-content .cm-scroller').evaluate((el) => {
  const { top } = el.getBoundingClientRect()
  const line = [...el.querySelectorAll('.cm-line')]
    .find((l) => l.textContent!.trim() && l.getBoundingClientRect().bottom > top + 1)
  return { text: line?.textContent ?? '', y: line ? line.getBoundingClientRect().top - top : 0 }
})
async function expectTopLine(at: { text: string; y: number }): Promise<void> {
  await expect.poll(async () => {
    const now = await topLine()
    return now.text === at.text ? Math.abs(now.y - at.y) : now.text
  }).toBeLessThan(3)
}

/** CodeMirror corrects the offset once it has measured the lines it just drew. */
async function settledTop(): Promise<number> {
  let top = 0
  await expect.poll(async () => {
    const before = top
    top = await scrollTop()
    return top > 1000 && top === before
  }).toBe(true)
  return top
}

const menuEnabled = (top: string, label: string): Promise<boolean> => app.evaluate(({ Menu }, [top, label]) =>
  Menu.getApplicationMenu()!.items.find((i) => i.label === top)!.submenu!.items
    .find((i) => i.label === label)!.enabled, [top, label])
/** Playwright cannot press a native shortcut, so click the menu item that owns it. */
async function menu(top: string, label: string): Promise<void> {
  // The menu hears about a change a moment after the window shows it.
  await expect.poll(() => menuEnabled(top, label)).toBe(true)
  await app.evaluate(({ Menu }, [top, label]) => Menu.getApplicationMenu()!.items.find((i) => i.label === top)!
    .submenu!.items.find((i) => i.label === label)!.click(), [top, label])
}
const find = () => menu('File', 'Find Note…')

async function open(name: string): Promise<void> {
  await note(name).click()
  await expect(activeNote()).toHaveText(name)
  await expect(page.locator('.editor-pane')).not.toHaveAttribute('inert')
}

test('quick open lists the last notes, moves with the keyboard and gives the focus back', async () => {
  await launch({ 'One.md': '# One\n', 'Two.md': '# Two\n', 'Long.md': LONG })
  await find()
  await expect(box()).toContainText('Type a note’s file name')
  await expect(rows()).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(box()).toHaveCount(0)

  for (const name of ['One', 'Two', 'Long']) await open(name)
  await editor().click({ position: { x: 5, y: 5 } })
  await page.locator('.note-content .cm-scroller').evaluate((el) => { el.scrollTop = 2000 })
  const top = await settledTop()

  // The note on screen is not offered: Enter goes to the one before it.
  await find()
  await expect(field()).toBeFocused()
  await expect(rows()).toHaveText(['Two', 'One'])
  await expect(chosen()).toHaveText('Two')
  await page.keyboard.press('ArrowDown')
  await expect(chosen()).toHaveText('One')
  await page.keyboard.press('ArrowDown')
  await expect(chosen()).toHaveText('Two')
  await page.keyboard.press('ArrowUp')
  await expect(chosen()).toHaveText('One')

  await page.keyboard.press('Escape')
  await expect(box()).toHaveCount(0)
  await expect(editor()).toBeFocused()
  await expect.poll(async () => Math.abs(await scrollTop() - top)).toBeLessThan(5)

  // The same menu item opens and closes the box.
  await find()
  await expect(box()).toBeVisible()
  await find()
  await expect(box()).toHaveCount(0)

  await find()
  await expect(field()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(activeNote()).toHaveText('Two')
  await expect(editor()).toBeFocused()

  // Choosing the note already open leaves it alone.
  await find()
  await field().fill('two')
  await page.keyboard.press('Enter')
  await expect(box()).toHaveCount(0)
  await expect(editor()).toBeFocused()
})

test('quick open finds titles, aliases, folders and commands, and passes words to the text search', async () => {
  await launch({
    'Print shop.md': '# Shop\n',
    'people/Ada.md': '---\naliases: [Countess]\n---\n# Ada\n',
    'people/Blueprint.md': '# Plan\n\nA brass cogwheel.\n'
  })
  await find()
  // No note is open, so Print is not offered.
  await field().fill('print')
  await expect(rows()).toHaveText(['Print shop', 'Blueprint', 'Search text for “print”'])
  await page.keyboard.press('Enter')
  await expect(activeNote()).toHaveText('Print shop')

  await find()
  await field().fill('print')
  await expect(rows()).toHaveText(['Print shop', 'Blueprint', 'Print…', 'Search text for “print”'])

  await field().fill('countess')
  await expect(chosen()).toHaveText('Ada')
  await expect(box().getByRole('option').first()).toContainText('Countess · people')
  await field().fill('people')
  await expect(rows()).toHaveText(['Ada', 'Blueprint', 'Search text for “people”'])
  await box().getByRole('option', { name: 'Blueprint' }).click()
  await expect(activeNote()).toHaveText('Blueprint')

  // A command does what its menu item does.
  await find()
  await field().fill('reading')
  await expect(rows()).toHaveText(['Reading', 'Toggle Reading', 'Search text for “reading”'])
  await page.keyboard.press('Enter')
  await expect(editor()).toHaveAttribute('contenteditable', 'false')

  await find()
  await field().fill('cogwheel')
  await expect(rows()).toHaveText(['Search text for “cogwheel”'])
  await page.keyboard.press('Enter')
  await expect(page.locator('.search-box')).toBeFocused()
  await expect(page.locator('.search-box')).toHaveValue('cogwheel')
  await expect(page.locator('.search-result-title')).toHaveText(['Plan'])

  await editor().click()
  await menu('File', 'Search Text…')
  await expect(page.locator('.search-box')).toBeFocused()
})

test('Back and Forward return to the cursor and scroll position, and stop at the ends', async () => {
  await launch({ 'Long.md': LONG, 'Short.md': '# Short\n', 'Other.md': '# Other\n' })
  await expect(back()).toBeDisabled()
  await expect(forward()).toBeDisabled()
  await open('Long')
  // Opening the current note again adds nothing.
  await note('Long').click()
  await expect(back()).toBeDisabled()
  expect(await menuEnabled('Go', 'Back')).toBe(false)

  // Leave the cursor after the title and scroll away from it.
  await editor().locator('.cm-line').first().click()
  await page.keyboard.press('End')
  await page.locator('.note-content .cm-scroller').evaluate((el) => { el.scrollTop = 3000 })
  const top = await settledTop()
  await find()
  await field().fill('short')
  await page.keyboard.press('Enter')
  await expect(activeNote()).toHaveText('Short')

  await expect.poll(() => menuEnabled('Go', 'Back')).toBe(true)
  await menu('Go', 'Back')
  await expect(activeNote()).toHaveText('Long')
  await expect(editor()).toBeFocused()
  await expect.poll(async () => Math.abs(await scrollTop() - top)).toBeLessThan(5)
  await expect(back()).toBeDisabled()
  await page.keyboard.insertText(' edited')
  await expect(editor().locator('.cm-line').first()).toHaveText(/Long edited$/)

  // Unsaved text is saved on the way, as when opening any other note.
  await forward().click()
  await expect(activeNote()).toHaveText('Short')
  await expect(forward()).toBeDisabled()
  expect(readFileSync(join(vault, 'Long.md'), 'utf8')).toMatch(/^# Long edited\n/)

  // Following a link adds an entry, and a new note drops the ones ahead.
  await back().click()
  await expect(activeNote()).toHaveText('Long')
  await page.locator('.note-content .cm-scroller').evaluate((el) => { el.scrollTop = 0 })
  await page.locator('.cm-wikilink', { hasText: 'Short' }).click()
  await expect(activeNote()).toHaveText('Short')
  await back().click()
  await expect(activeNote()).toHaveText('Long')
  await open('Other')
  await expect(forward()).toBeDisabled()
  await back().click()
  await expect(activeNote()).toHaveText('Long')

  // Settings covers the note; Back uncovers it.
  await page.getByRole('button', { name: '⚙ Settings' }).click()
  await expect(page.locator('.settings-title')).toHaveText('Settings')
  await back().click()
  await expect(editor()).toBeVisible()
  await expect(activeNote()).toHaveText('Long')
})

test('Cancel on unsaved text keeps the note and its place in the history', async () => {
  await launch({ 'One.md': '# One\n', 'Two.md': '# Two\n' })
  await page.getByRole('button', { name: '⚙ Settings' }).click()
  await page.getByRole('button', { name: 'Edit the file' }).click()
  const config = page.locator('.settings-body .cm-content')
  await config.click()
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.insertText('[editor]\nautosaveOnSwitch = false\n')
  await page.keyboard.press(`${MOD}+s`)
  await expect(page).toHaveTitle('Nodebook')
  await page.locator('.settings-close').click()

  await open('One')
  await open('Two')
  await editor().click()
  await page.keyboard.insertText('draft ')
  await back().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(activeNote()).toHaveText('Two')
  await expect(editor()).toContainText('draft')
  await expect(forward()).toBeDisabled()
  await back().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click()
  await expect(activeNote()).toHaveText('One')
  await forward().click()
  await expect(editor()).not.toContainText('draft')
})

test('Back returns from a citation, skips a deleted note, and forgets another vault', async () => {
  const quote = 'The engine weaves algebraic patterns.'
  const book = `# Book\n\n${quote}\n`
  const start = book.indexOf(quote)
  await launch({
    'Book.md': book,
    'Claim.md': `---\nkind: claim\nsource: Book.md\ncite:\n  - chunk: 1\n    span: ${start}-${start + quote.length}\n    quote: "${quote}"\n---\n\n# Claim\n`,
    'Gone.md': '# Gone\n'
  })
  await open('Claim')
  await page.locator('.sources .source-cite').click()
  await expect(activeNote()).toHaveText('Book')
  await back().click()
  await expect(activeNote()).toHaveText('Claim')
  await forward().click()
  await expect(activeNote()).toHaveText('Book')

  await open('Gone')
  await open('Claim')
  renameSync(join(vault, 'Gone.md'), join(work, 'Gone.md'))
  await expect(note('Gone')).toHaveCount(0)
  await back().click()
  await expect(activeNote()).toHaveText('Book')
  await forward().click()
  await expect(activeNote()).toHaveText('Claim')

  const second = join(work, 'second')
  mkdirSync(second)
  writeFileSync(join(second, 'Elsewhere.md'), '# Elsewhere\n')
  await openVault(second)
  await expect(note('Elsewhere')).toBeVisible()
  await expect(back()).toBeDisabled()
  await find()
  await expect(rows()).toHaveCount(0)
})

test('leaving a map adds an entry, and Back to map wins while it is shown', async () => {
  await launch({ 'Hub.md': '# Hub\n\n[[Leaf]]\n', 'Leaf.md': '# Leaf\n', 'First.md': '# First\n' })
  await open('First')
  await open('Hub')
  await page.locator('.graph-open-btn').click()
  await expect(page.locator('.graph-view')).toBeVisible()
  await page.locator('.search-box').fill('Leaf')
  await page.locator('.search-result-title', { hasText: 'Leaf' }).click()
  await expect(editor()).toContainText('Leaf')
  const toMap = page.getByRole('button', { name: /Back to map/ })
  await expect(toMap).toBeVisible()

  await back().click()
  await expect(page.locator('.graph-view')).toBeVisible()
  await expect(toMap).toHaveCount(0)
  await forward().click()
  await expect(editor()).toContainText('Leaf')
  await expect(toMap).toBeVisible()

  // The map, then the note it covered, then the note before that.
  await back().click()
  await expect(page.locator('.graph-view')).toBeVisible()
  await back().click()
  await expect(editor()).toContainText('Hub')
  await expect(page.locator('.graph-view')).toHaveCount(0)
  await back().click()
  await expect(editor()).toContainText('First')
  await expect(back()).toBeDisabled()
})

test('closing a map keeps the notes opened after it', async () => {
  await launch({ 'Hub.md': '# Hub\n\n[[Leaf]]\n', 'Leaf.md': '# Leaf\n', 'Last.md': '# Last\n' })
  await open('Hub')
  await page.locator('.graph-open-btn').click()
  await page.locator('.search-box').fill('Leaf')
  await page.locator('.search-result-title', { hasText: 'Leaf' }).click()
  await expect(editor()).toContainText('Leaf')
  await page.locator('.search-box').fill('')
  await open('Last')
  await page.getByRole('button', { name: /Back to map/ }).click()
  await page.locator('.graph-close').click()
  await expect(editor()).toContainText('Last')
  await expect(forward()).toBeDisabled()
  await back().click()
  await expect(editor()).toContainText('Leaf')
})

test('the editor and the map leave the Back and Forward keys to the menu, and the editor still indents', async () => {
  await launch({ 'One.md': 'word\n' })
  await open('One')
  const line = editor().locator('.cm-line').first()
  await line.click()
  await page.evaluate(() => {
    const seen: boolean[] = []
    ;(window as unknown as { seen: boolean[] }).seen = seen
    window.addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow')) seen.push(e.defaultPrevented) })
  })
  const pressBoth = async (): Promise<boolean[]> => {
    await page.keyboard.press(`${MOD}+Alt+ArrowLeft`)
    await page.keyboard.press(`${MOD}+Alt+ArrowRight`)
    return page.evaluate(() => (window as unknown as { seen: boolean[] }).seen.splice(0))
  }
  expect(await pressBoth()).toEqual([false, false])
  await page.keyboard.press(`${MOD}+]`)
  await expect.poll(() => line.evaluate((el) => el.textContent)).toBe('  word')
  await page.keyboard.press(`${MOD}+[`)
  await expect.poll(() => line.evaluate((el) => el.textContent)).toBe('word')

  await page.locator('.graph-open-btn').click()
  await page.locator('.graph-node.is-focus').focus()
  expect(await pressBoth()).toEqual([false, false])
})

async function rename(item: ReturnType<typeof note>, to: string): Promise<void> {
  await item.click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename' }).click()
  await page.locator('.modal-input').fill(to)
  await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
}

test('Back follows renamed notes and folders', async () => {
  await launch({ 'old/Kept.md': '# Kept\n', 'Named.md': '# Named\n', 'Last.md': '# Last\n' })
  await open('Kept')
  await open('Named')
  await open('Last')
  await rename(note('Named'), 'Renamed')
  await expect(note('Renamed')).toBeVisible()
  await rename(page.locator('.tree-folder', { hasText: 'old' }).first(), 'new')
  await expect(page.locator('.tree-folder', { hasText: 'new' })).toBeVisible()
  await back().click()
  await expect(editor()).toContainText('Named')
  await back().click()
  await expect(editor()).toContainText('Kept')
})

test('Back drops a selection when a rename changed the text before it', async () => {
  // The longer name moves the first KEEP to where the second one was.
  await launch({ 'One.md': '[[X]]\nKEEP\nKEEP\n', 'Two.md': '# Two\n', 'X.md': '# X\n' })
  await open('One')
  await editor().getByText('KEEP').nth(1).dblclick()
  await open('Two')
  await rename(note('X'), 'Longer')
  await page.getByRole('button', { name: 'Update', exact: true }).click()
  await expect(note('Longer')).toBeVisible()
  await back().click()
  await expect(editor()).toContainText('KEEP')
  await expect(editor()).toBeFocused()
  await page.keyboard.insertText('+')
  await page.keyboard.press(`${MOD}+s`)
  const saved = () => readFileSync(join(vault, 'One.md'), 'utf8')
  await expect.poll(saved).toContain('+')
  expect(saved().replace('+', '')).toBe('[[Longer]]\nKEEP\nKEEP\n')
})

test('Back returns to a place left after a heading link, and in an outline map', async () => {
  const lines = Array.from({ length: 200 }, (_, i) => `Line ${i}\n\n`).join('')
  await launch({
    'Start.md': '# Start\n\n[[Long#Second]]\n',
    'Long.md': `# Long\n\n${lines}## Second\n\n${lines}`,
    'Plan.map.md': Array.from({ length: 200 }, (_, i) => `- [[Start|Item ${i}]]\n`).join('')
  })
  await open('Start')
  await page.locator('.cm-wikilink').click()
  await expect(activeNote()).toHaveText('Long')
  await expect(editor().getByText('Second')).toBeVisible()
  await page.locator('.note-content .cm-scroller').evaluate((el) => { el.scrollTop = 1500 })
  await settledTop()
  const at = await topLine()
  expect(at.text).toMatch(/^Line \d+$/)

  // Closing Settings or the map shows the same place, and does not repeat the jump.
  await page.getByRole('button', { name: '⚙ Settings' }).click()
  await page.locator('.settings-close').click()
  await expectTopLine(at)
  await page.locator('.graph-open-btn').click()
  await page.locator('.graph-close').click()
  await expectTopLine(at)
  await expect(page.locator('.graph-open-btn')).toBeFocused()

  await note('Plan.map').click()
  const map = page.locator('.map-view')
  await map.evaluate((el) => { el.scrollTop = 1200 })
  await map.getByRole('button', { name: 'Item 60', exact: true }).click()
  await expect(activeNote()).toHaveText('Start')
  await back().click()
  await expect.poll(() => map.evaluate((el) => el.scrollTop)).toBe(1200)
  await expect(map.getByRole('button', { name: 'Item 60', exact: true })).toBeFocused()
  await back().click()
  await expect(activeNote()).toHaveText('Long')
  await expectTopLine(at)
})

test('Back finds the row of an outline map after a branch above it was closed', async () => {
  await launch({ 'A.md': '# A\n', 'B.md': '# B\n', 'Plan.map.md': '- Group\n  - [[A|Read]]\n- [[B|Read]]\n' })
  await open('Plan.map')
  const map = page.locator('.map-view')
  await map.getByRole('button', { name: 'Group' }).click()
  const links = map.getByRole('button', { name: 'Read', exact: true })
  await expect(links).toHaveCount(1)
  await links.click()
  await expect(activeNote()).toHaveText('B')
  await back().click()
  await expect(links).toHaveCount(2)
  await expect(links.nth(1)).toBeFocused()
})

test('the list of notes is one stop for Tab, and the arrow keys move in it', async () => {
  await launch({ 'A.md': '# A\n', 'Z.md': '# Z\n', 'dir/In.md': '# In\n', 'dir/sub/Deep.md': '# Deep\n' })
  const folder = page.locator('.tree-folder').first()
  const sub = page.locator('.tree-folder').nth(1)
  await open('Z')
  await page.locator('.file-tree').focus()
  await expect(note('Z')).toBeFocused() // the open note
  await page.keyboard.press('Home')
  await expect(folder).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(sub).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(note('Deep')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft') // closes the inner folder
  await page.keyboard.press('ArrowLeft')
  await expect(folder).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(note('In')).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await expect(note('A')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(activeNote()).toHaveText('A')

  // Tab leaves the list, and comes back to the same row.
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('.file-tree :focus, .file-tree:focus')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(note('A')).toBeFocused()
})
