import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// A `list` code block shows the notes that match, and *Keep this list* writes one.

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const block = (...lines: string[]): string => ['```list', ...lines, '```'].join('\n')

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(vault, path)), { recursive: true })
  writeFileSync(join(vault, path), text)
}

async function launch(notes: Record<string, string>): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-lists-'))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  mkdirSync(vault)
  for (const [path, content] of Object.entries(notes)) write(path, content)
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: profile }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vault)
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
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

const disk = (path: string): string => readFileSync(join(vault, path), 'utf8')
const line = (text: string) => page.locator('.note-pane .cm-line', { hasText: text }).first()
const list = () => page.locator('.note-pane .cm-note-list')
const at = () => page.locator('.note-pane .cm-activeLine')
const box = () => page.getByRole('textbox', { name: 'Search notes' })
const keep = () => page.getByRole('button', { name: 'Keep this list' })
const unsaved = /●/

/** The rows of a list, each as its cells, with the headings first. */
const rows = (of: Locator): Promise<string[][]> => of.first().locator('tr').evaluateAll((all) =>
  all.map((row) => [...row.children].map((cell) => (cell as HTMLElement).innerText)))
const expectRows = (expected: string[][], of = list()) => expect.poll(() => rows(of)).toEqual(expected)

async function open(path: string): Promise<void> {
  await page.locator('.tree-file').filter({ hasText: new RegExp(`^${path}●?$`) }).first().click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText(path)
}
async function view(name: string): Promise<void> {
  await page.getByRole('button', { name: /^View: / }).click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(page.getByRole('button', { name: `View: ${name}` })).toBeVisible()
}
async function save(): Promise<void> {
  await page.keyboard.press(`${MOD}+s`)
  await expect(page).not.toHaveTitle(unsaved)
}

test('a list follows other notes while this one has unsaved text', async () => {
  await launch({
    'Books.md': `Start\n\n${block('status:: active', 'columns: year, by', 'sort: year')}\n\n${block('status:: active')}\n\nEnd\n`,
    'Engine.md': '# Engine\n\nstatus:: active\nyear:: 1843\nby:: [[Nobody]]\nby:: <b>Ada</b>\n',
    'Loom.md': '# Loom\n\nstatus:: active\nyear:: 987\n',
    'Paused.md': '# Paused\n\nstatus:: paused\n'
  })
  await open('Books')
  await expectRows([['Note', 'year', 'by'], ['Loom', '987', ''], ['Engine', '1843', 'Nobody\n<b>Ada</b>']])
  await expect(list()).toHaveCount(2)

  await line('Start').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' typed')
  await expect(page).toHaveTitle(unsaved)
  write('Paused.md', '# Paused\n\nstatus:: active\nyear:: 1200\n')
  await expectRows([['Note', 'year', 'by'], ['Loom', '987', ''], ['Paused', '1200', ''], ['Engine', '1843', 'Nobody\n<b>Ada</b>']])
  await expectRows([['Note'], ['Engine'], ['Loom'], ['Paused']], list().nth(1))

  // The text, the cursor and undo are as they were.
  await expect(page).toHaveTitle(unsaved)
  await page.keyboard.type('!')
  await expect(at()).toHaveText('Start typed!')
  await page.keyboard.press(`${MOD}+z`)
  await expect(line('Start')).toHaveText('Start')
  await expect(page).not.toHaveTitle(unsaved)
  await expect(list()).toHaveCount(2)

  await view('Reading')
  await expectRows([['Note'], ['Engine'], ['Loom'], ['Paused']], list().nth(1))
  await expect(page.locator('.note-pane .cm-line').filter({ hasText: 'status' })).toHaveCount(0)
  write('Loom.md', '# Loom\n')
  await expectRows([['Note'], ['Engine'], ['Paused']], list().nth(1))
  await view('Code')
  await expect(line('columns: year, by')).toBeVisible()
  await expect(list()).toHaveCount(0)
  for (const mode of ['Reading', 'Code', 'Live preview']) await view(mode)
  await expectRows([['Note'], ['Engine'], ['Paused']], list().nth(1))
})

test('a link in a cell opens the note its own row means', async () => {
  await launch({
    'List.md': `Who\n\n${block('author::', 'columns: author')}\n`,
    'a/Ada.md': '# Ada of a\n', 'a/One.md': '# One\n\nauthor:: [[Ada]]\n',
    'b/Ada.md': '# Ada of b\n', 'b/Two.md': '# Two\n\nauthor:: [[Ada]]\n'
  })
  for (const mode of ['Live preview', 'Reading']) {
    await open('List')
    await view(mode)
    await expectRows([['Note', 'author'], ['One', 'Ada'], ['Two', 'Ada']])
    const link = list().locator('tr').nth(2).getByRole('link', { name: 'Ada' })
    if (mode === 'Reading') await link.press('Enter')
    else await link.click()
    await expect(line('Ada of')).toHaveText(/Ada of b$/)
  }
  await open('List')
  await list().getByRole('link', { name: 'One' }).click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('One')
})

test('a line it cannot read is named, and the list is never the whole vault', async () => {
  await launch({
    'List.md': `${block('status:: active', 'limit: 5')}\n\n${block('status: active')}\n\n${block('status:: none')}\n`,
    'Engine.md': '# Engine\n\nstatus:: active\n',
    'Other.md': '# Other\n'
  })
  await open('List')
  await view('Reading')
  await expectRows([['Note'], ['Engine']])
  await expect(list().nth(0)).toContainText('This list cannot read this line: limit: 5')
  await expect(list().nth(1)).toContainText('This list cannot read this line: status: active')
  await expect(list().nth(1).locator('table')).toHaveCount(0)
  await expect(list().nth(2)).toHaveText('No notes match.')
})

test('print shows the same list, and says when it could not be read', async () => {
  await launch({
    'List.md': `# List\n\n${block('status:: active', 'columns: year', 'sort: year down', 'nonsense')}\n`,
    'Engine.md': '# Engine\n\nstatus:: active\nyear:: 1843\n',
    'Loom.md': '# Loom\n\nstatus:: active\nyear:: 987\n'
  })
  await open('List')
  const expected = [['Note', 'year'], ['Engine', '1843'], ['Loom', '987']]
  await expectRows(expected)
  await page.evaluate(() => {
    window.print = () => {
      document.querySelector('#printed')?.remove()
      document.body.append(Object.assign(document.createElement('div'),
        { id: 'printed', innerHTML: document.querySelector('.print-reader')!.innerHTML }))
    }
  })
  const print = () => app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'print'))
  const printed = page.locator('#printed')
  await print()
  await expectRows(expected, printed)
  await expect(printed).toContainText('This list cannot read this line: nonsense')

  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('index:queryNotes')
    ipcMain.handle('index:queryNotes', () => { throw new Error('no index') })
  })
  await print()
  await expect(printed).toContainText('This list could not be read.')
  await expect(printed.locator('table')).toHaveCount(0)
})

test('a rename counts and follows a link in a list, and no other code', async () => {
  const note = (name: string): string => `Who\n\n${block(`author:: [[${name}]]`)}\n\n\`\`\`text\nauthor:: [[Ada]]\n\`\`\`\n`
  await launch({ 'List.md': note('Ada'), 'Ada.md': '# Ada\n', 'Engine.md': '# Engine\n\nauthor:: [[Ada]]\n' })
  await open('List')
  await expectRows([['Note'], ['Engine']])
  await page.locator('.tree-file').filter({ hasText: /^Ada$/ }).click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('Countess')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toContainText('2 links')
  await page.getByRole('button', { name: 'Update', exact: true }).click()
  await expect.poll(() => disk('List.md')).toBe(note('Countess'))
  await expectRows([['Note'], ['Engine']])
})

test('Keep this list writes into the open note, or starts a new one', async () => {
  await launch({
    'Mine.md': '# Mine\n\nFirst words.\n\nLast words.\n',
    'Engine.md': '# Engine\n\nstatus:: active\n'
  })
  // No note is open.
  await expect(page.locator('.tree-file')).toHaveCount(2)
  await box().fill('engine')
  await expect(page.locator('.search-hit')).toHaveCount(1)
  await expect(keep()).toHaveCount(0)
  await box().fill('Status:: ACTIVE')
  await keep().click()
  await page.getByRole('dialog').getByRole('textbox').fill('Kept')
  await page.keyboard.press('Enter')
  await expectRows([['Note'], ['Engine']])
  expect(disk('Kept.md')).toBe(`# Kept\n\n${block('Status:: ACTIVE')}\n`)

  await box().fill('')
  await open('Mine')
  await line('First words.').click()
  await box().fill('status::')
  await keep().click()
  await expectRows([['Note'], ['Engine']])
  await page.keyboard.type('Below')
  await expect(line('Below')).toBeVisible()
  await page.keyboard.press(`${MOD}+z`)
  await page.keyboard.press(`${MOD}+z`)
  await expect(list()).toHaveCount(0)
  await page.keyboard.press(`${MOD}+Shift+z`)
  await save()
  expect(disk('Mine.md')).toBe(`# Mine\n\nFirst words.\n\n${block('status::')}\n\nLast words.\n`)

  // Reading cannot be edited, so this asks for a new note as well.
  await view('Reading')
  await keep().click()
  await page.getByRole('dialog').getByRole('textbox').fill('Second')
  await page.keyboard.press('Enter')
  await expect.poll(() => existsSync(join(vault, 'Second.md')) && disk('Second.md')).toBe(`# Second\n\n${block('status::')}\n`)
})

test('Keep this list keeps the note that a link in the search means', async () => {
  await launch({
    'Ada.md': '# Ada\n', 'b/Ada.md': '# Other Ada\n', 'b/List.md': '# List\n\nText\n',
    'One.md': '# One\n\nauthor:: [[Ada]]\n', 'b/Two.md': '# Two\n\nauthor:: [[Ada]]\n'
  })
  await open('List')
  await line('Text').click()
  await box().fill('author:: [[Ada]]')
  await expect(page.locator('.search-hit')).toHaveCount(1)
  await keep().click()
  await expectRows([['Note'], ['One']])
  await save()
  expect(disk('b/List.md')).toContain('author:: [[vault/Ada]]')
})

test('a list drops its old answer while its own text is being changed', async () => {
  await launch({ 'List.md': `Top\n\n${block('status:: active')}\n\nEnd\n`, 'Engine.md': '# Engine\n\nstatus:: active\n' })
  await open('List')
  await expectRows([['Note'], ['Engine']])
  await line('Top').click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(at()).toHaveText('status:: active')
  await page.keyboard.press('End')
  await page.keyboard.type('x')
  const updated = page.evaluate(() => new Promise<void>((done) => {
    const stop = window.nodebook.onIndexChanged(() => { stop(); done() })
  }))
  write('Engine.md', '# Engine\n\nstatus:: paused\n')
  await updated
  await page.keyboard.press('Backspace')
  await line('Top').click()
  await expect(list()).toHaveText('No notes match.')
})

test('a vault that cannot be opened leaves the one before it working', async () => {
  test.skip(process.platform === 'win32' || process.getuid?.() === 0, 'needs a folder that cannot be read')
  await launch({ 'List.md': `Top\n\n${block('status:: active')}\n`, 'Engine.md': '# Engine\n\nstatus:: active\n' })
  await open('List')
  await expectRows([['Note'], ['Engine']])
  const other = join(work, 'other')
  mkdirSync(join(other, 'locked'), { recursive: true })
  writeFileSync(join(other, 'Secret.md'), '# Secret\n\nstatus:: active\n')
  chmodSync(join(other, 'locked'), 0)
  try {
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    }, other)
    await page.getByRole('button', { name: 'Open vault', exact: true }).click()
    await expect(page.getByText("Couldn't open vault")).toBeVisible()
  } finally {
    chmodSync(join(other, 'locked'), 0o755)
  }
  write('Loom.md', '# Loom\n\nstatus:: active\n')
  await expectRows([['Note'], ['Engine'], ['Loom']])
  await expect(page.locator('.tree-file')).toHaveCount(3)
})

test('the arrow keys and a click go into a list and out of it', async () => {
  await launch({
    'List.md': `Above\n\n${block('status:: active', 'columns: year')}\n\n| a |\n| - |\n\nBelow\n`,
    'Engine.md': '# Engine\n\nstatus:: active\nyear:: 1843\n'
  })
  await open('List')
  await expectRows([['Note', 'year'], ['Engine', '1843']])
  await line('Above').click()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await expect(list()).toHaveCount(1)
  for (const text of ['```list', 'status:: active', 'columns: year', '```']) {
    await page.keyboard.press('ArrowDown')
    await expect(at()).toHaveText(text)
  }
  await page.keyboard.press('ArrowDown')
  await expectRows([['Note', 'year'], ['Engine', '1843']])
  await page.keyboard.press('ArrowDown')
  await expect(at()).toHaveText('| a |')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(at()).toHaveText('```')
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp')
  await expect(at()).toHaveText('Above')

  // Tab leaves the note and does not stop at a link in the list.
  await expect(list()).toHaveCount(1)
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !document.activeElement!.closest('.cm-content'))).toBe(true)

  await list().locator('td').nth(1).click()
  await expect(at()).toHaveText('status:: active')
  await page.keyboard.type('ly')
  await line('Below').click()
  await expect(list()).toHaveText('No notes match.')
})
