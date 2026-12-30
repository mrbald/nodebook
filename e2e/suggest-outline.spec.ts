import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const QUOTE = 'The council met at dawn.'

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

function write(path: string, content: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true })
  writeFileSync(join(vault, path), content)
}
const read = (path: string): string => readFileSync(join(vault, path), 'utf8')

async function launch(notes: Record<string, string>, settings = ''): Promise<void> {
  work = mkdtempSync(join(realpathSync(tmpdir()), 'nodebook-outline-'))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  if (settings) writeFileSync(join(profile, 'settings.toml'), settings)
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
  await expect(page.locator('.vault-path')).toBeVisible()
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

/** Click the menu item, as its shortcut or the reader would. */
async function suggest(): Promise<void> {
  const item = (act: boolean): Promise<boolean> => app.evaluate(({ Menu }, act) => {
    const found = Menu.getApplicationMenu()!.items.find((i) => i.label === 'View')!
      .submenu!.items.find((i) => i.label === 'Suggest an Outline…')!
    if (act) found.click()
    return found.enabled
  }, act)
  await expect.poll(() => item(false)).toBe(true)
  await item(true)
}
const file = (name: string) => page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}$`) })
const activeNote = () => page.locator('.tree-file.active .tree-name')
const dialog = () => page.getByRole('dialog', { name: /^Suggest/ })
const rows = () => dialog().getByRole('treeitem')
const row = (title: string) => rows().filter({ has: page.locator('.outline-title').getByText(title, { exact: true }) })
const tickBox = (title: string) => row(title).locator('.outline-check')
const save = () => dialog().getByRole('button', { name: /^(Save outline|Add) / })
const back = () => page.getByRole('button', { name: 'Back', exact: true })
const resize = (width: number, height: number): Promise<void> => app.evaluate(({ BrowserWindow }, [width, height]) =>
  BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height])

async function open(name: string): Promise<void> {
  await file(name).click()
  await expect(activeNote()).toHaveText(name)
  await expect(page.locator('.editor-pane')).not.toHaveAttribute('inert')
}

const COMPUTING = {
  'topics/Computing.md': '# Computing\n\nHow machines came to count.\n\nabout:: [[Engine]]\nabout:: [[Ada]]\n',
  'topics/Engine.md': '# Engine\n\nA mill made of brass wheels.\n\nuses:: [[Punched card]]\n',
  'topics/Ada.md': '# Ada\n\nShe wrote the first program.\n',
  'topics/Punched card.md': '# Punched card\n\nHoles that hold a pattern.\n',
  'Elsewhere.md': '# Elsewhere\n\nSee [[Harbour]].\n',
  'Harbour.md': '# Harbour\n'
}

test('makes an outline from the open note, after a look at one of its notes', async () => {
  await launch(COMPUTING)
  await open('Computing')
  await page.locator('.note-content .cm-content').click()
  await suggest()
  await expect(row('Computing')).toHaveAttribute('aria-checked', 'true')
  await expect(save()).toHaveText('Save outline (4 notes)')
  await expect(dialog().getByText('.map.md in topics')).toBeVisible()

  // Closing gives the focus back to the note.
  await page.keyboard.press('Escape')
  await expect(dialog()).toHaveCount(0)
  await expect(page.locator('.note-content .cm-content')).toBeFocused()

  // The first lines show here. Open goes to the note, and Back returns.
  await suggest()
  await row('Ada').locator('.outline-title').click()
  await expect(dialog().locator('.outline-excerpt')).toContainText('She wrote the first program.')
  await dialog().getByRole('button', { name: 'Open', exact: true }).click()
  await expect(dialog()).toHaveCount(0)
  await expect(activeNote()).toHaveText('Ada')
  await back().click()
  await expect(activeNote()).toHaveText('Computing')

  // Clearing a note clears what is under it. Ticking one ticks what is above it.
  await suggest()
  await expect(row('Engine')).toContainText('1 ticked inside')
  await tickBox('Engine').click()
  await expect(save()).toHaveText('Save outline (2 notes)')
  await row('Engine').locator('.outline-toggle').click()
  await expect(row('Punched card')).toHaveAttribute('aria-checked', 'false')
  await tickBox('Punched card').click()
  await expect(row('Engine')).toHaveAttribute('aria-checked', 'true')
  await tickBox('Ada').click()
  await expect(save()).toHaveText('Save outline (3 notes)')

  // A name that is taken is said, and the ticks stay.
  write('topics/Machines.map.md', '- mine\n')
  await dialog().getByRole('textbox', { name: 'Name' }).fill('Machines')
  await save().click()
  await expect(dialog().getByRole('alert')).toHaveText('There is already an outline with this name.')
  expect(read('topics/Machines.map.md')).toBe('- mine\n')
  await dialog().getByRole('textbox', { name: 'Name' }).fill('Old machines')
  await save().click()
  await expect(dialog()).toHaveCount(0)
  await expect(activeNote()).toHaveText('Old machines.map')
  await expect(page.locator('.map-view .map-link')).toHaveText(['Computing', 'Engine', 'Punched card'])
  expect(read('topics/Old machines.map.md')).toContain('- [[Computing]]\n  - [[Engine]]\n    - [[Punched card]]\n')
})

test('suggests again when a note became another one, and never swaps it without asking', async () => {
  await launch({ ...COMPUTING, 'topics/Difference engine.md': '# Difference engine\n' })
  await open('Computing')
  await suggest()
  await tickBox('Ada').click()
  await expect(save()).toHaveText('Save outline (3 notes)')

  write('topics/Engine.md', `${COMPUTING['topics/Engine.md']}\nsame_as:: [[Difference engine]]\n`)
  await save().click()
  await expect(dialog().getByRole('alert')).toHaveText(
    'Some notes changed since this was suggested. This is a new suggestion with your ticks. Check it, then save the outline.')
  expect(existsSync(join(vault, 'topics/Computing outline.map.md'))).toBe(false)
  await expect(row('Difference engine')).toHaveAttribute('aria-checked', 'true')
  await expect(row('Engine')).toHaveCount(0)
  await expect(row('Ada')).toHaveAttribute('aria-checked', 'false')
  await expect(save()).toHaveAttribute('aria-disabled', 'false')
  await save().click()
  await expect(activeNote()).toHaveText('Computing outline.map')
  expect(read('topics/Computing outline.map.md')).toBe(
    '# Computing outline\n\n- [[Computing]]\n  - [[Difference engine]]\n    - [[Punched card]]\n')
})

test('asks about unsaved text first, then reads what was saved', async () => {
  await launch(COMPUTING, '[editor]\nautosaveOnSwitch = false\n')
  await open('Harbour')
  await page.locator('.note-content .cm-content').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText('\nSee [[Ada]].\n')
  await suggest()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.note-content')).toContainText('See')
  expect(read('Harbour.md')).toBe(COMPUTING['Harbour.md'])

  await suggest()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(row('Harbour')).toBeVisible()
  await expect(row('Ada')).toHaveAttribute('aria-checked', 'true')
  expect(read('Harbour.md')).toContain('See [[Ada]].')
})

test('makes an outline of the whole vault from its map, or from another centre', async () => {
  await launch(COMPUTING)
  await page.getByRole('button', { name: 'Whole vault map' }).click()
  await page.getByRole('button', { name: 'Suggest an outline…' }).click()
  await expect(dialog().getByRole('combobox', { name: 'Start from' })).toHaveValue('Whole vault')
  await expect(rows()).toHaveCount(2)
  await expect(save()).toHaveText('Save outline (6 notes)')

  // Any note can be the centre, not only those on offer.
  const centre = dialog().getByRole('combobox', { name: 'Start from' })
  await centre.click()
  await expect(dialog().getByRole('option').first()).toHaveText('Whole vault')
  await centre.fill('harb')
  await expect(dialog().getByRole('option')).toHaveText(['Harbour'])
  // Escape closes the list before the dialog.
  await page.keyboard.press('Escape')
  await expect(dialog().getByRole('option')).toHaveCount(0)
  await centre.fill('harb')
  await page.keyboard.press('Enter')
  await expect(centre).toHaveValue('Harbour')
  await expect(row('Harbour')).toHaveAttribute('aria-level', '1')
  await expect(save()).toHaveText('Save outline (2 notes)')

  await centre.click()
  await dialog().getByRole('option', { name: 'Whole vault' }).click()
  await expect(save()).toHaveText('Save outline (6 notes)')
  await save().click()
  await expect(activeNote()).toHaveText('Vault outline.map')
  expect(read('Vault outline.map.md').match(/\[\[[^\]]+\]\]/g)).toEqual(
    expect.arrayContaining(['[[Computing]]', '[[Ada]]', '[[Harbour]]']))
  // The map is still there to go back to.
  await back().click()
  await expect(page.getByRole('button', { name: 'Suggest an outline…' })).toBeFocused()
})

/** A finished, unmerged run with two themes. */
function seedBook(run: string): void {
  const notes = `.distill/${run}/notes`
  const source = `---\nkind: document\n---\n# Council book\n\n## Dawn\n\n${QUOTE}\n`
  const start = source.indexOf(QUOTE)
  const cite = `---\nsource: Council book.md\ncite:\n  - chunk: 1\n    span: ${start}-${start + QUOTE.length}\n    where: "Dawn"\n    quote: "${QUOTE}"\n---\n`
  write(`${notes}/Council book.md`, source)
  for (const [theme, ...members] of [['Rights', 'Free speech', 'Free assembly'], ['Trade', 'Harbour dues']]) {
    write(`${notes}/${theme}.md`, `---\nkind: theme\n---\n# ${theme}\n\nsource:: [[Council book]]\n`)
    for (const member of members) {
      write(`${notes}/${member}.md`, `${cite}# ${member}\n\nStaged words on ${member}.\n\nsource:: [[Council book]]\npart_of:: [[${theme}]]\n`)
    }
  }
  write(`.distill/${run}/meta.json`, JSON.stringify({ source: 'Council book.md', notes: 5, themes: ['Rights', 'Trade'] }))
}

test('shows the outline of a book before the merge, and saves it after', async () => {
  await launch({ 'Mine.md': '# Mine\n' })
  await page.evaluate(() => window.nodebook.distillListRuns())
  seedBook('council-book')
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
  await page.locator('.run-item-open').press('Enter')

  await page.getByRole('button', { name: 'Suggest an outline…' }).click()
  await expect(dialog().getByText('These notes are not in the vault until you merge.')).toBeVisible()
  await expect(save()).toHaveCount(0)
  await expect(rows()).toHaveCount(2)
  await expect(row('Rights')).toContainText('2 ticked inside')
  await row('Rights').locator('.outline-toggle').click()
  await row('Free speech').click()
  await expect(dialog().locator('.outline-excerpt')).toContainText('Staged words on Free speech.')
  await dialog().getByRole('button', { name: 'Open', exact: true }).click()
  await expect(dialog()).toHaveCount(0)
  await expect(page.locator('.staged-note')).toContainText('Staged words on Free speech.')
  await page.getByRole('button', { name: /Back to (map|themes)/ }).first().click()
  await expect(page.getByRole('button', { name: 'Suggest an outline…' })).toBeFocused()

  await page.locator('.distill-merge-btn').click()
  await page.getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeVisible()
  await suggest()
  await expect(dialog().getByRole('combobox', { name: 'Start from' })).toHaveValue('Council book')
  await expect(rows()).toHaveCount(2)
  await expect(save()).toHaveText('Save outline (5 notes)')
  await save().click()
  await expect(activeNote()).toHaveText('Council book outline.map')
  expect(read('Sources/Council book outline.map.md')).toContain('- [[Rights]]\n  - [[Free ')
  // Back shows the book again.
  await back().click()
  await expect(page.locator('.book-information')).toBeVisible()
})

// Tabs, two kinds of bullet, spaces at a line's end, CRLF and a comment, as people leave them.
const MINE = '# My machines  \r\n\r\nwords of my own\r\n\r\n* [[Computing]] \r\n\t* plain text\r\n<!-- keep -->\r\n\r\n## Edges\r\n- [[Computing]] near [[Computing]]\r\n\r\nthe end'

/** The file without the lines that were added. */
function withoutAdded(text: string, old: string): string {
  const left = old.split('\n')
  return text.split('\n').filter((line) => line === left[0] && (left.shift(), true)).join('\n')
}

test('adds to an outline a reader wrote and leaves every byte of it alone', async () => {
  await launch({ ...COMPUTING, 'C#.md': '# C#\n\nuses:: [[Computing]]\n', 'Mine.map.md': MINE }, '[editor]\nautosaveOnSwitch = false\n')
  await open('Mine.map')

  // Unsaved text comes first, through the usual question.
  await page.getByTitle('View mode').click()
  await page.getByRole('menuitemradio', { name: 'Code' }).click()
  await page.locator('.note-content .cm-content').click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('draft ')
  await page.getByRole('button', { name: 'Suggest additions…' }).click()
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(dialog()).toHaveAccessibleName('Suggest additions to “Mine”')
  expect(read('Mine.map.md')).toBe(MINE)
  await expect(page.locator('.note-content .cm-line').first()).toHaveText(/^# My machines/)

  // What the outline has shows without a check box.
  await expect(row('Computing')).toContainText('in the outline')
  await expect(row('Computing')).not.toHaveAttribute('aria-checked')
  await expect(tickBox('Computing')).toHaveCount(0)
  await tickBox('Ada').click()
  await expect(row('Ada')).toHaveAttribute('aria-checked', 'false')

  // The file changed meanwhile: say so, suggest again and keep the ticks.
  const changed = MINE.replace('words of my own', 'other words')
  write('Mine.map.md', changed)
  await save().click()
  await expect(dialog().getByRole('alert')).toContainText('The outline changed')
  expect(read('Mine.map.md')).toBe(changed)
  await expect(row('Ada')).toHaveAttribute('aria-checked', 'false')
  await expect(row('Engine')).toHaveAttribute('aria-checked', 'true')
  await expect(save()).toHaveAttribute('aria-disabled', 'false')
  await save().click()

  await expect(dialog()).toHaveCount(0)
  // No link can hold a “#”, so this one is named instead.
  await expect(page.getByText('no link can lead there: C#')).toBeVisible()
  const text = read('Mine.map.md')
  expect(text).toContain('[[Engine]]')
  expect(text).not.toContain('[[Ada]]')
  expect(text.length).toBeGreaterThan(changed.length)
  expect(withoutAdded(text, changed)).toBe(changed)
  await expect(page.locator('.note-content')).toContainText('Engine')

  await page.getByRole('button', { name: 'Suggest additions…' }).click()
  await expect(row('Engine')).toHaveCount(0)
  await expect(row('Ada')).toHaveAttribute('aria-checked', 'true')
})

test('works by keyboard alone in a small window with a long tree', async () => {
  const notes: Record<string, string> = {}
  const links = (names: string[]): string => names.map((name) => `has:: [[${name}]]\n`).join('')
  const seven = (name: string): string[] => [1, 2, 3, 4, 5, 6, 7].map((n) => `${name}${n}`)
  const children = Array.from({ length: 14 }, (_, i) => `N${i + 1}`)
  notes['Hub.md'] = `# Hub\n\nThe middle.\n\n${links(children)}`
  for (const child of children) {
    notes[`${child}.md`] = `# ${child}\n\nAbout ${child}.\n\n${links(seven(`${child}-`))}`
    for (const leaf of seven(`${child}-`)) notes[`${leaf}.md`] = `# ${leaf}\n`
  }
  await launch(notes)
  await resize(550, 420)
  await open('Hub')
  // The middle of this note is a list of links, and a click on one opens it.
  await page.locator('.note-content .cm-line').first().click()
  await suggest()
  await expect(save()).toHaveText('Save outline (57 notes)')
  const centre = dialog().getByRole('combobox', { name: 'Start from' })
  await expect(centre).toBeFocused()

  // The tree is one stop. The dialog fits, and so does the line in use.
  await page.keyboard.press('Tab')
  await expect(row('Hub')).toBeFocused()
  const focused = () => page.evaluate(() => document.activeElement?.querySelector('.outline-title')?.textContent ?? '')
  await page.keyboard.press('ArrowDown')
  const cleared = await focused()
  await page.keyboard.press('Space')
  await expect(save()).toHaveText('Save outline (49 notes)')
  await page.keyboard.press('End')
  const more = rows().filter({ hasText: '7 more' })
  await expect(more).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(save()).toHaveText('Save outline (105 notes)')
  await expect(more).toHaveCount(0)
  // The focus goes on at the first note that came.
  await expect(row(cleared)).toHaveAttribute('aria-checked', 'false')
  expect(await focused()).toMatch(/^N\d+$/)

  // Open every branch from the bottom up.
  await page.keyboard.press('End')
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowUp')
  }
  await expect(rows()).toHaveCount(113)
  await expect(row('Hub')).toBeFocused()
  await page.keyboard.press('End')
  await expect(rows().last()).toBeFocused()
  for (const part of [rows().last(), centre, save(), dialog().getByRole('textbox', { name: 'Name' }), dialog()]) {
    await expect(part).toBeInViewport({ ratio: 1 })
  }
  const tree = await dialog().getByRole('tree').boundingBox()
  expect(tree!.height).toBeGreaterThan(90)
  expect((await dialog().boundingBox())!.width).toBeGreaterThan(500)
  const place = dialog().getByText('.map.md in the vault’s top folder')
  expect(await place.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)

  // Left steps out to the note above. Space clears it with all under it.
  await page.keyboard.press('ArrowLeft')
  expect(await focused()).toMatch(/^N\d+$/)
  await page.keyboard.press('Space')
  await expect(save()).toHaveText('Save outline (97 notes)')

  await page.keyboard.press('Tab')
  await expect(dialog().getByRole('button', { name: 'Open', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog().getByRole('textbox', { name: 'Name' })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Everything')
  await page.keyboard.press('Enter')
  await expect(dialog()).toHaveCount(0)
  await expect.poll(() => existsSync(join(vault, 'Everything.map.md'))).toBe(true)
  expect(read('Everything.map.md').match(/^ *- \[\[/gm)!.length).toBeGreaterThanOrEqual(97)
})
