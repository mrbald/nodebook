import { test, expect, launchElectron, expectElectronExit } from './electron'
import { passageText } from './passage'
import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// Text selected in a note becomes the quote of a new note, which leads back to it.

let app: ElectronApplication
let closed = true
let page: Page
let work: string
let vault: string

const disk = (path: string): string => readFileSync(join(vault, path), 'utf8')

async function start(): Promise<void> {
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: join(work, 'profile') }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
}

async function openVault(): Promise<void> {
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vault)
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
  await expect(page.locator('.tree-file').first()).toBeVisible()
}

async function launch(notes: Record<string, string>, settings = ''): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-thought-'))
  vault = join(work, 'vault')
  mkdirSync(join(work, 'profile'))
  writeFileSync(join(work, 'profile', 'settings.toml'), settings)
  for (const [path, content] of Object.entries(notes)) {
    mkdirSync(dirname(join(vault, path)), { recursive: true })
    writeFileSync(join(vault, path), content)
  }
  await start()
  await openVault()
}

async function stop(): Promise<void> {
  if (closed) return
  expectElectronExit(app)
  const exited = app.waitForEvent('close')
  await app.evaluate(({ app }) => setImmediate(() => app.exit())).catch(() => {})
  await exited
}

test.afterEach(async () => {
  await stop()
  rmSync(work, { recursive: true, force: true })
})

const note = (name: string) => page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}$`) })
const editor = () => page.locator('.note-content .cm-content')
const problem = () => page.getByRole('alert')
const reason = () => page.locator('.modal-reason')
const source = () => page.locator('.sources button.source-cite')
const back = () => page.getByRole('button', { name: 'Back', exact: true })
const menu = (command: string): Promise<void> => app.evaluate(({ BrowserWindow }, command) =>
  BrowserWindow.getAllWindows()[0].webContents.send('menu:command', command), command)
const expectOpen = (name: string): Promise<void> => expect(page.locator('.tree-file.active .tree-name')).toHaveText(name)
const selected = (): Promise<string> => page.evaluate(() => getSelection()!.toString())

async function open(name: string): Promise<void> {
  await note(name).click()
  await expectOpen(name)
  await expect(page.locator('.editor-pane')).not.toHaveAttribute('inert')
}
async function view(name: string): Promise<void> {
  await page.getByRole('button', { name: /^View:/ }).click()
  await page.getByRole('menuitemradio', { name }).click()
}

/** Drags over the note from before the words `first` to after the words `last`. */
async function drag(first: string, last: string): Promise<void> {
  const [from, to] = await editor().evaluate((root, [first, last]) => {
    const place = (words: string, end: boolean): { x: number; y: number } => {
      const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const at = node.textContent!.indexOf(words)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + words.length)
        const box = range.getBoundingClientRect()
        return { x: end ? box.right : box.left, y: box.top + box.height / 2 }
      }
      throw new Error(`“${words}” is not on screen.`)
    }
    return [place(first, false), place(last, true)]
  }, [first, last])
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 3 })
  await page.mouse.move(to.x, to.y, { steps: 3 })
  await page.mouse.up()
}
/** A note that was opened only a moment ago can still draw a table again, which ends a
 *  selection in it. A real mouse that crosses the window ends the drag too early. Then
 *  drag again, as a reader would. */
const pick = (first: string, last = first): Promise<void> => expect(async () => {
  await drag(first, last)
  const text = await selected()
  expect(text).toContain(first)
  expect(text).toContain(last)
}).toPass()

async function name(text: string): Promise<void> {
  await page.locator('.modal-input').fill(text)
  await page.locator('.modal-input').press('Enter')
}
async function keepAs(title: string): Promise<void> {
  await menu('new-note-from-selection')
  await name(title)
  await expectOpen(title)
  await expect(source()).toHaveCount(1)
}
async function rename(item: ReturnType<typeof note>, to: string, links = true): Promise<void> {
  await item.click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename' }).click()
  await name(to)
  if (links) await page.getByRole('dialog').getByRole('button', { name: 'Update', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

const BOOK = [
  '---', 'author: Ada', '---', '# Engine', '', 'It weaves [[Algebra]] patterns.', '', 'status:: active', 'and so on.', '',
  'The end of it.', ''
].join('\r\n')

test('a passage across paragraphs becomes a quote, with the unsaved edits and the line ends of the file', async () => {
  await launch({ 'Engine.md': BOOK, 'Algebra.md': '# Algebra\n' })
  await open('Engine')
  await editor().getByText('The end of it.').click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' Or not.')
  await pick('It weaves', 'and so on.')
  await keepAs('My thought')

  // Saved as leaving the note does, and nothing else in it changed.
  const file = BOOK.replace('The end of it.', 'The end of it. Or not.')
  expect(disk('Engine.md')).toBe(file)
  const quote = file.slice(file.indexOf('It weaves'), file.indexOf('and so on.') + 10)
  const at = file.indexOf(quote)
  expect(disk('My thought.md')).toBe(`---
source: Engine
cite:
  - chunk: 0
    span: ${at}-${at + quote.length}
    quote: ${JSON.stringify(quote).replace('[[', '\\u005b[')}
---

# My thought

> It weaves \\[\\[Algebra\\]\\] patterns.
>
> status:\\: active
> and so on.

Source: [[Engine]]

`)
  await expect(problem()).toHaveCount(0)
  // It reads as the source does, and only the source is a link.
  expect(await editor().innerText()).toContain('It weaves [[Algebra]] patterns.')
  expect(await editor().innerText()).toContain('status:: active')
  await expect(page.locator('.note-content .cm-wikilink')).toHaveText(['Engine'])

  // The cursor is below the quote.
  await page.keyboard.type('I think so too.')
  await source().click()
  await expectOpen('Engine')
  await expect.poll(() => passageText(page)).toBe('It weaves Algebra patterns.\nstatus:: active\nand so on.')
  expect(disk('My thought.md')).toMatch(/Source: \[\[Engine\]\]\n\nI think so too\.$/)
  expect(disk('Engine.md')).toBe(file)
})

test('Back returns to the selected passage', async () => {
  const filler = Array.from({ length: 80 }, (_, i) => `Line ${i} of the book.`).join('\n\n')
  await launch({ 'Book.md': `# Book\n\n${filler}\n\nA brass cogwheel turned twice.\n\n${filler}\n` })
  await open('Book')
  await page.locator('.search-box').fill('cogwheel')
  await page.locator('.search-hit').click()
  await expect(page.locator('.cm-passage').first()).toBeInViewport()
  await pick('brass cogwheel')
  // The file tree comes back.
  await page.locator('.search-box').fill('')
  await keepAs('Wheels')
  await back().click()
  await expectOpen('Book')
  await expect(page.locator('.cm-line', { hasText: 'brass cogwheel' })).toBeInViewport()
  await expect.poll(selected).toBe('brass cogwheel')
})

for (const mode of ['Code', 'Live', 'Reading']) {
  test(`it works in ${mode} view and from the ⌘K box`, async () => {
    await launch({ 'Book.md': '# Book\n\nOne **brass** cogwheel turned twice.\n' })
    await open('Book')
    await view(mode)
    await pick('cogwheel turned')
    await keepAs('First')
    expect(disk('First.md')).toContain('\n> cogwheel turned\n\nSource: [[Book]]\n')
    // Also from Reading view, the new note can be written in.
    await page.keyboard.type('Mine.')
    await expect(editor()).toContainText('Mine.')

    await open('Book')
    await view(mode)
    await pick('turned twice')
    await menu('find-note')
    await page.getByRole('combobox').fill('from selection')
    await page.keyboard.press('Enter')
    await name('Second')
    await expectOpen('Second')
    expect(disk('Second.md')).toContain('\n> turned twice\n')
    expect(disk('First.md')).toMatch(/\n\nMine\.$/)
  })
}

test('rows of a table are quoted as they are in the file', async () => {
  const table = '| Year | Who |\n| ---: | --- |\n| 1815 | Ada |\n| 1791 | Charles |'
  await launch({ 'Dates.md': `# Dates\n\nSome dates.\n\n${table}\n\nThat is all.\n` })
  await open('Dates')
  await view('Reading')
  // Reading view draws the table, and a selection there is one of the browser.
  await pick('1815', 'Charles')
  await keepAs('Rows')
  expect(disk('Rows.md')).toContain('    quote: "| 1815 | Ada |\\n| 1791 | Charles |"\n')
  await source().click()
  await expectOpen('Dates')
  // Live view opens the table at the cursor.
  await expect.poll(() => passageText(page)).toBe('| 1815 | Ada |\n| 1791 | Charles |')

  await view('Reading')
  await expect(page.locator('tr.is-passage')).toHaveCount(2)
  await pick('1791')
  await menu('find-note')
  await page.getByRole('combobox').fill('from selection')
  await page.keyboard.press('Enter')
  await name('Row')
  await expectOpen('Row')
  expect(disk('Row.md')).toContain('    quote: "| 1791 | Charles |"\n')

  await open('Dates')
  await view('Live')
  await pick('Some dates.', 'That is all.')
  await keepAs('Whole')
  expect(disk('Whole.md')).toContain(`    quote: ${JSON.stringify(`Some dates.\n\n${table}\n\nThat is all.`)}\n`)
  await expect(page.locator('.note-content .cm-table')).toHaveCount(0)
})

test('in Reading view a selection can start or end in a table', async () => {
  const table = '| Year | Who |\n| ---: | --- |\n| 1815 | Ada |\n| 1791 | Charles |'
  await launch({ 'Dates.md': `# Dates\n\nSome dates.\n\n${table}\n\nThat is all.\n` })
  for (const [title, first, last, quote] of [
    ['Into', 'dates.', '1791', `dates.\n\n${table}`],
    ['Out of', '1815', 'That is', '| 1815 | Ada |\n| 1791 | Charles |\n\nThat is']
  ]) {
    await open('Dates')
    await view('Reading')
    await pick(first, last)
    await keepAs(title)
    expect(disk(`${title}.md`)).toContain(`    quote: ${JSON.stringify(quote)}\n`)
  }
})

test('the quote still checks after renames, a restart and a new index', async () => {
  const text = (topic: string): string => `---\nkind: document\n---\n# Page\n\nThe same words.\n\nOnly ${topic} says this.\n`
  await launch({
    'Research/Topic A/Source 1 - Page.md': text('A'),
    'Research/Topic B/Source 1 - Page.md': text('B')
  })
  const folder = (name: string) => page.locator('.tree-folder').filter({ hasText: name })
  await page.locator('.tree-file').nth(1).click()
  await expect(editor()).toContainText('Only B says this.')
  await pick('same words.')
  await keepAs('Mine')
  const before = disk('Mine.md')
  expect(before).toContain('\nsource: Research/Topic B/Source 1 - Page\n')

  await rename(folder('Topic A'), 'Old', false)
  await expect(folder('Old')).toBeVisible()
  await rename(folder('Topic B'), 'Topic A')
  await rename(page.locator('.tree-file', { hasText: 'Source 1 - Page' }).last(), 'Source 1 - Paper')
  await expect.poll(() => disk('Mine.md')).toBe(before.replaceAll('Topic B/Source 1 - Page', 'Topic A/Source 1 - Paper'))

  await stop()
  rmSync(join(vault, '.nodebook'), { recursive: true, force: true })
  await start()
  await openVault()
  await open('Mine')
  await source().click()
  await expectOpen('Source 1 - Paper')
  await expect(editor()).toContainText('Only B says this.')
  await expect.poll(() => passageText(page)).toBe('same words.')
  await expect(problem()).toHaveCount(0)
})

test('a passage that moved and is there twice opens the source and marks nothing', async () => {
  await launch({ 'Book.md': '# Book\n\nThe cat sat.\n\nThen the cat sat again.\n' })
  await open('Book')
  await pick('cat sat')
  await keepAs('Cat')
  writeFileSync(join(vault, 'Book.md'), '# A book\n\nThe cat sat.\n\nThen the cat sat again.\n')
  await source().click()
  await expectOpen('Book')
  await expect(problem()).toContainText('“Book” has this passage in more than one place, so none is marked.')
  await expect(page.locator('.cm-passage')).toHaveCount(0)
})

test('it says why there is no note from a selection', async () => {
  await launch({
    'Book.md': '---\nauthor: Ada\n---\n# Book\n\nSome words.\n',
    'Part #2.md': '# Part\n\nMore words.\n'
  }, '[editor]\nautosaveOnSwitch = false\n')
  await open('Book')
  await editor().getByText('Some words.').click()
  await menu('new-note-from-selection')
  await expect(problem()).toContainText('Select the text for the new note first.')
  await view('Code')
  await pick('author: Ada')
  await menu('new-note-from-selection')
  await expect(problem()).toContainText('The properties at the top do not count.')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Only the part below the properties counts, and a name for an outline does not work.
  // A drag from selected text would move that text, so first select nothing.
  await editor().getByText('Some words.').click()
  await pick('author', 'Some words.')
  await menu('new-note-from-selection')
  await name('Plan.map')
  await expect(reason()).toContainText('“Plan.map” would be an outline.')
  await name('Plan')
  await expectOpen('Plan')
  expect(disk('Plan.md')).toContain('    quote: "# Book\\n\\nSome words."\n')
  expect(existsSync(join(vault, 'Plan.map.md'))).toBe(false)

  await open('Part #2')
  await pick('More words.')
  await menu('new-note-from-selection')
  await expect(problem()).toContainText('“Part #2” cannot be the source of a note, because a link cannot hold its name.')

  // Cancel leaves the keyboard and the selection in the note.
  await open('Book')
  await pick('Some words.')
  await menu('new-note-from-selection')
  await expect(page.locator('.modal-input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editor()).toBeFocused()
  await expect.poll(selected).toBe('Some words.')

  // Text that the reader discards is in no file, so there is nothing to quote.
  await open('Book')
  await editor().getByText('Some words.').click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' Unsaved ones.')
  await pick('Unsaved ones.')
  await menu('new-note-from-selection')
  await name('Lost')
  await page.getByRole('dialog').getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(problem()).toContainText('“Book” has changed since you selected the text.')
  await expect(editor()).not.toContainText('Unsaved')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(existsSync(join(vault, 'Lost.md'))).toBe(false)
})

for (const command of ['new-note-from-selection', 'new-note']) {
  test(`no key reaches the open note while another is being made (${command})`, async () => {
    const book = '# Book\n\nSome words.\n'
    await launch({ 'Book.md': book })
    await open('Book')
    await pick('Some words.')
    // Makes the note only when told to.
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
      const create = handlers.get('fs:createFile')!
      const waiting = new Promise<void>((resolve) => { (globalThis as { makeIt?: () => void }).makeIt = resolve })
      handlers.set('fs:createFile', async (...args) => { await waiting; return create(...args) })
    })
    await menu(command)
    await name('Mine')
    await page.keyboard.type('gone')
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.keyboard.type('gone')
    await expect(editor()).toContainText('Some words.')
    await app.evaluate(() => (globalThis as { makeIt?: () => void }).makeIt!())
    await expectOpen('Mine')
    expect(disk('Book.md')).toBe(book)
    expect(disk('Mine.md')).not.toContain('gone')
  })
}

test('Cancel leaves the file and the unsaved edits as they were', async () => {
  const book = '# Book\n\nSome words.\n\nThe end.\n'
  await launch({ 'Book.md': book })
  await open('Book')
  await editor().getByText('The end.').click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' Or not.')
  await pick('Some words.')
  await menu('new-note-from-selection')
  await expect(page.locator('.modal-input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editor()).toBeFocused()
  expect(disk('Book.md')).toBe(book)
  await expect(page).toHaveTitle('● Nodebook')
  await expect(editor()).toContainText('The end. Or not.')

  // Neither does a name that is taken lose the keyboard.
  await menu('new-note-from-selection')
  await name('Book')
  await expect(problem()).toContainText('Couldn\'t create “Book”.')
  await expect(editor()).toBeFocused()
})

test('after Discard the selection no longer counts', async () => {
  const cats = '# Cats\n\ncat sat. cat ran.\n'
  await launch({ 'Cats.md': cats }, '[editor]\nautosaveOnSwitch = false\n')
  await open('Cats')
  await pick('cat sat. ')
  await page.keyboard.press('Backspace')
  await expect(editor()).not.toContainText('sat')
  await pick('cat')
  await menu('new-note-from-selection')
  await name('Mine')
  await page.getByRole('dialog').getByRole('button', { name: 'Discard', exact: true }).click()
  // The saved text is the same up to there, but its first “cat” is the one that sat.
  await expect(problem()).toContainText('“Cats” has changed since you selected the text. Select it again.')
  await expect(editor()).toContainText('cat sat. cat ran.')
  expect(existsSync(join(vault, 'Mine.md'))).toBe(false)
  expect(disk('Cats.md')).toBe(cats)
})

test('a note that changes behind the ⌘K box is not quoted', async () => {
  await launch({ 'Dog.md': '# Pet\n\ncat sat.\n' })
  await open('Dog')
  await pick('cat')
  await menu('find-note')
  await expect(page.getByRole('combobox')).toBeFocused()
  writeFileSync(join(vault, 'Dog.md'), '# Pet\n\ndog sat.\n')
  await expect(editor()).toContainText('dog sat.')
  await page.getByRole('combobox').fill('from selection')
  await page.keyboard.press('Enter')
  await name('Mine')
  await expect(problem()).toContainText('“Dog” has changed since you selected the text. Select it again.')
  expect(existsSync(join(vault, 'Mine.md'))).toBe(false)
})

test('a space in a table is no selected text', async () => {
  await launch({ 'Towns.md': '# Towns\n\n| Town | Land |\n| --- | --- |\n| New York | America |\n' })
  await open('Towns')
  await view('Reading')
  await expect(page.locator('.cm-table td').first()).toHaveText('New York')
  await expect(async () => {
    await page.locator('.cm-table td').first().evaluate((cell) => {
      const text = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT).nextNode()!
      getSelection()!.setBaseAndExtent(text, 3, text, 4)
    })
    expect(await selected()).toBe(' ')
  }).toPass()
  await menu('new-note-from-selection')
  await expect(problem()).toContainText('Select the text for the new note first.')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
