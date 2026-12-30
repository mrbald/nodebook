import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

async function launch(notes: Record<string, string>): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-heading-'))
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
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vault)
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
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
const disk = (path: string): string => readFileSync(join(vault, path), 'utf8')
const note = (name: string) => page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}$`) })
const editor = () => page.locator('.note-pane .cm-content')
const opened = () => page.locator('.tree-file.active .tree-name')
const dialog = () => page.getByRole('dialog')
const choose = (name: string) => dialog().getByRole('button', { name, exact: true }).click()

const headings = () => page.getByRole('complementary', { name: 'Note connections' }).locator('.heading-link')
const marked = () => page.locator('.heading-link[aria-current="location"]')
const command = (id: string) => app.evaluate(({ BrowserWindow }, cmd) =>
  BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), id)

async function newWords(words: string): Promise<void> {
  await page.locator('.modal-input').fill(words)
  await choose('Rename')
}

const FILLER = 'Some text.\n\n'.repeat(60)
const PLAN = `# Plan\r\n\r\nSee [[#First steps]].\r\n\r\n${FILLER}## First **steps** ##\r\n\r\nWords.\r\n`
const LINKS = `---
up: "[[Plan#First steps]]"
---
# Links

[[Plan#first steps|body]] and [[Plan]], not \`[[Plan#First steps]]\`.

| Where |
| --- |
| [[Plan#First steps\\|cell]] |
`
const MAP = '# Map\n\n- [[Plan#First steps]]\n'

test('renaming a heading keeps every link to it', async () => {
  await launch({ 'Plan.md': PLAN, 'Links.md': LINKS, 'All.map.md': MAP })
  await note('Plan').click()
  await expect(headings()).toHaveText(['Plan', 'First steps'])

  // The command takes the heading the cursor is under, with its marks.
  await headings().nth(1).click()
  await expect(marked()).toHaveText('First steps')
  await command('rename-heading')
  await expect(page.locator('.modal-input')).toHaveValue('First **steps**')
  await newWords('What *comes* next')
  await expect(dialog()).toContainText('Update 5 links in 3 notes?')
  await choose('Update')

  await expect(headings()).toHaveText(['Plan', 'What comes next'])
  await expect(marked()).toHaveText('What comes next')
  expect(disk('Plan.md')).toBe(
    PLAN.replace('First **steps**', 'What *comes* next').replace('#First steps', '#What comes next'))
  expect(disk('Links.md')).toBe(LINKS
    .replace('up: "[[Plan#First steps', 'up: "[[Plan#What comes next')
    .replace('#first steps|body', '#What comes next|body')
    .replace('#First steps\\|cell', '#What comes next\\|cell'))
  expect(disk('All.map.md')).toBe('# Map\n\n- [[Plan#What comes next]]\n')

  // The links open it: from a table, from the text and from the same note.
  for (const name of ['cell', 'body']) {
    await note('Links').click()
    await page.locator('.cm-wikilink', { hasText: name }).click()
    await expect(opened()).toHaveText('Plan')
    await expect(marked()).toHaveText('What comes next')
  }
  await headings().first().click()
  await expect(marked()).toHaveText('Plan')
  await page.locator('.cm-wikilink').first().click()
  await expect(marked()).toHaveText('What comes next')
})

test('Rename only changes the heading alone, and unsaved text is kept', async () => {
  const links = '[[Plan#Old]]\n'
  await launch({ 'Plan.md': '# Plan\n\n## Old\n\n## Taken\n', 'Links.md': links })
  await note('Plan').click()
  await editor().click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await page.keyboard.insertText('Unsaved.\n')
  await headings().nth(1).click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename Heading…' }).click()
  await newWords('Taken')
  await expect(dialog()).toContainText('Update 1 link in 1 note?')
  await expect(dialog()).toContainText('Another heading here has the same words')
  await choose('Rename only')
  await expect(headings()).toHaveText(['Plan', 'Taken', 'Taken'])
  expect(disk('Plan.md')).toBe('# Plan\n\n## Taken\n\n## Taken\nUnsaved.\n')
  expect(disk('Links.md')).toBe(links)
})

test('a note that another program changes meanwhile is left alone', async () => {
  const before = '# Progress\n\nProject A\n\n## Notes\n'
  await launch({ 'Plan.md': before, 'Links.md': '[[Plan#Progress]]\n' })
  await note('Plan').click()
  await headings().first().click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename Heading…' }).click()
  await newWords('Done')
  await expect(dialog()).toContainText('Update 1 link in 1 note?')
  // Another heading now has the same words at the same place.
  const theirs = `# Progress\n\nProject B\n\n${before}`
  write('Plan.md', theirs)
  await choose('Update')
  await expect(page.getByRole('alert')).toContainText('The note changed. Try again.')
  expect(disk('Plan.md')).toBe(theirs)
  expect(disk('Links.md')).toBe('[[Plan#Progress]]\n')
})

test('a heading that has to keep its words says why', async () => {
  const book = '---\nkind: document\n---\n# Book\n\n## Part\n'
  const plan = '# Plan\n\n## Old\n'
  await launch({ 'Book.md': book, 'Plan.md': plan, 'Links.md': '[[Plan#Old]]\n' })
  await note('Book').click()
  await expect(headings()).toHaveText(['Book', 'Part'])
  await headings().nth(1).click()
  await expect(marked()).toHaveText('Part')
  await command('rename-heading')
  await expect(page.getByText('Quotes are checked against the text of a converted document')).toBeVisible()
  await expect(dialog()).toHaveCount(0)
  expect(disk('Book.md')).toBe(book)

  // Words that would not stay the words of the heading.
  await note('Plan').click()
  await expect(headings()).toHaveText(['Plan', 'Old'])
  await headings().nth(1).click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename Heading…' }).click()
  await newWords('New #')
  await expect(page.getByText('can\'t be the words of this heading')).toBeVisible()
  expect(disk('Plan.md')).toBe(plan)
  expect(disk('Links.md')).toBe('[[Plan#Old]]\n')
})
