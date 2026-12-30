import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const filler = (n: number): string => Array.from({ length: n }, (_, i) => `Line ${i} of the text.\n\n`).join('')

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

async function launch(notes: Record<string, string>): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-outline-'))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  for (const [path, content] of Object.entries(notes)) {
    mkdirSync(dirname(join(vault, path)), { recursive: true })
    writeFileSync(join(vault, path), content)
  }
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
const note = (name: string) => page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}●?$`) })
const opened = () => page.locator('.tree-file.active .tree-name')
const editor = () => page.locator('.note-pane .cm-content')
const panel = () => page.getByRole('complementary', { name: 'Note connections' })
const headings = () => panel().locator('.heading-link')
const marked = () => panel().locator('.heading-link[aria-current="location"]')
const link = (text: string) => page.locator('.cm-wikilink', { hasText: text })
const row = (name: string) => page.locator('.map-view').getByRole('button', { name, exact: true })
const menu = (id: string) => app.evaluate(({ BrowserWindow }, cmd) =>
  BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), id)

async function view(name: string): Promise<void> {
  await page.getByRole('button', { name: /^View: / }).click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(page.getByRole('button', { name: `View: ${name}` })).toBeVisible()
}

/** The line is at the top of the editor, not merely somewhere in view. */
async function expectAtTop(text: string): Promise<void> {
  const line = page.locator('.note-pane .cm-line', { hasText: text }).first()
  await expect.poll(async () => {
    const box = await line.boundingBox()
    const pane = await page.locator('.note-pane .cm-scroller').boundingBox()
    return box && pane ? Math.abs(box.y - pane.y) < 40 : null
  }).toBe(true)
}

test('the side panel lists headings, jumps to one and marks where the cursor is', async () => {
  await launch({
    'Long.md': `---\naliases: [x]\n---\n# Start\n\n${filler(40)}## The **middle**\n\n${filler(40)}# End\n\n${filler(40)}`,
    'Short.md': '# Only one\n\nText\n'
  })
  await note('Long').click()
  await expect(headings()).toHaveText(['Start', 'The middle', 'End'])

  await headings().nth(1).click()
  await expectAtTop('The **middle**')
  await expect(editor()).toBeFocused()
  await expect(marked()).toHaveText('The middle')

  await headings().nth(2).press('Enter')
  await expectAtTop('# End')
  await expect(marked()).toHaveText('End')

  // The mark follows the cursor, and the list follows the text.
  await page.keyboard.press('ArrowUp')
  await expect(marked()).toHaveText('The middle')
  await page.keyboard.insertText('\n\n## Added\n\n')
  await expect(headings()).toHaveText(['Start', 'The middle', 'Added', 'End'])
  await expect(marked()).toHaveText('Added')

  await note('Short').click()
  await expect(editor()).toContainText('Only one')
  await expect(panel().getByRole('heading', { name: 'Headings' })).toHaveCount(0)
})

test('a very long note gets its whole list, and a link reaches its last heading', async () => {
  const parts = Array.from({ length: 300 }, (_, i) => `## Part ${i}\n\n${filler(60)}`).join('')
  await launch({ 'Long.md': parts, 'Links.md': 'Go to [[Long#part 299]].\n' })
  await note('Links').click()
  await link('part 299').click()
  await expect(opened()).toHaveText('Long')
  await expect(headings()).toHaveCount(300)
  await expect(marked()).toHaveText('Part 299')
  await expect(marked()).toBeInViewport()
  await expectAtTop('## Part 299')
})

for (const mode of ['Code', 'Live preview', 'Reading']) {
  test(`links open at a heading in ${mode}`, async () => {
    await launch({
      'Links.md': `# Links\n\n[[Target#the big IDEA|across]]\n\n[[#Further *down*|within]]\n\n[[Target#Nowhere|missing]]\n\n${filler(40)}## Further down\n\n${filler(40)}`,
      'Target.md': `# Target\n\n${filler(40)}## The **Big** Idea\n\nFirst\n\n${filler(40)}## The Big Idea\n\nSecond\n\n${filler(40)}`
    })
    await note('Links').click()
    await view(mode)
    const follow = async (text: string): Promise<void> => {
      if (mode !== 'Code') return link(text).click()
      const line = page.locator('.cm-line', { hasText: `|${text}]]` })
      await line.click({ position: { x: 30, y: 8 }, modifiers: ['ControlOrMeta'] })
    }

    if (mode !== 'Code') await expect(link('within')).not.toHaveClass(/is-ghost/)
    await follow('within')
    await expect(opened()).toHaveText('Links')
    await expectAtTop('Further down')
    await expect(marked()).toHaveText('Further down')

    await headings().first().click()
    await follow('across')
    await expect(opened()).toHaveText('Target')
    await expect(marked()).toHaveText('The Big Idea')
    await expect(headings().nth(1)).toHaveAttribute('aria-current', 'location') // the first of the two

    await note('Links').click()
    await expect(opened()).toHaveText('Links')
    await follow('missing')
    await expect(opened()).toHaveText('Target')
    await expect(page.locator('.error-banner')).toContainText('“Target” has no heading “Nowhere”.')
    await expectAtTop('# Target'.slice(mode === 'Reading' ? 2 : 0))
  })
}

test('a jump within the note keeps unsaved text', async () => {
  await launch({ 'Note.md': `# One\n\n[[#Two]]\n\n${filler(40)}# Two\n` })
  await note('Note').click()
  await headings().first().click()
  await expect(editor()).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' unsaved')
  await link('Two').click()
  await expect(marked()).toHaveText('Two')
  await expect(headings()).toHaveText(['One unsaved', 'Two'])
  await expect(page.locator('.tree-dirty')).toBeVisible()
  expect(disk('Note.md')).toContain('# One\n')
})

const MAP = '# Plan\n\n- Topics\n  - [[Ada]]\n    - [[Work#Notes|Engine]]\n  - plain\n- [[Missing]]\n\n## Edges\n- [[Ada]] studied [[Work#Notes]]\n'
const NOTES = { 'Plan.map.md': MAP, 'Ada.md': '# Ada\n', 'Work.md': `# Work\n\n${filler(40)}## Notes\n\n${filler(40)}` }

test('an outline map can be edited as Code and keeps unsaved text between views', async () => {
  await launch(NOTES)
  await note('Plan.map').click()
  await expect(page.getByRole('button', { name: 'View: Outline' })).toBeVisible()
  await expect(row('Ada').first()).toBeVisible()
  await expect(page.locator('.cm-editor')).toHaveCount(0)

  await view('Code')
  await expect(headings()).toHaveText(['Plan', 'Edges'])
  await page.locator('.cm-line', { hasText: 'plain' }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' text')
  await expect(page.locator('.tree-dirty')).toBeVisible()

  await view('Outline')
  await expect(page.locator('.map-node-label', { hasText: 'plain text' })).toBeVisible()
  await expect(page.locator('.tree-dirty')).toBeVisible()
  expect(disk('Plan.map.md')).toBe(MAP)

  await view('Code')
  await expect(editor()).toContainText('plain text')
  await menu('save')
  await expect(page.locator('.tree-dirty')).toHaveCount(0)
  expect(disk('Plan.map.md')).toBe(MAP.replace('plain', 'plain text'))

  // The keys for views work here too, and leave the view of ordinary notes alone.
  await menu('mode-reading')
  await expect(page.getByRole('button', { name: 'View: Outline' })).toBeVisible()
  await menu('toggle-read')
  await expect(page.getByRole('button', { name: 'View: Code' })).toBeVisible()
  await note('Ada').click()
  await expect(page.getByRole('button', { name: 'View: Live preview' })).toBeVisible()
  await note('Plan.map').click()
  await expect(page.getByRole('button', { name: 'View: Outline' })).toBeVisible()
})

test('an outline map works from the keyboard', async () => {
  await launch(NOTES)
  await note('Plan.map').click()
  const topics = row('Topics')
  const ada = page.locator('.map-tree').getByRole('button', { name: 'Ada', exact: true })
  await topics.focus()
  await expect(topics).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(ada).toBeFocused()
  await page.keyboard.press('ArrowLeft') // closes the row
  await expect(row('Engine')).toHaveCount(0)
  await page.keyboard.press('ArrowDown') // so the next row is past it, and past plain text
  await expect(row('Missing')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowRight')
  await expect(row('Items under Ada')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(row('Engine')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(ada).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(topics).toBeFocused()
  await page.keyboard.press('Space')
  await expect(ada).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(ada).toBeVisible()

  // The key that asks to create a note does not also answer.
  await row('Missing').press('Enter')
  await expect(page.getByRole('dialog')).toContainText('Create “Missing”?')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()

  await row('Items under Ada').click()
  await expect(row('Engine')).toHaveCount(0)
  await row('Items under Ada').click()
  await row('Engine').press('Enter')
  await expect(opened()).toHaveText('Work')
  await expect(marked()).toHaveText('Notes')
})

test('a link to a heading in an outline map opens it as Code', async () => {
  await launch({ ...NOTES, 'Links.md': 'See [[Plan.map#Edges|its edges]].\n' })
  await note('Links').click()
  await link('its edges').click()
  await expect(page.getByRole('button', { name: 'View: Code' })).toBeVisible()
  await expect(marked()).toHaveText('Edges')
  await view('Outline')
  await expect(row('Topics')).toBeVisible()
})

test('an outline map can be printed', async () => {
  await launch(NOTES)
  await note('Plan.map').click()
  await expect(row('Ada').first()).toBeVisible()
  await page.evaluate(() => {
    window.print = () => { document.body.dataset.printed = document.querySelector('.print-reader')!.textContent! }
  })
  await menu('print')
  await expect.poll(() => page.evaluate(() => document.body.dataset.printed ?? '')).toContain('Ada')
})

test('Back returns to a map left as Code, and a map can link to its own headings', async () => {
  await launch({ 'Plan.map.md': `# Plan\n\n- [[Ada]]\n- [[#Notes]]\n\n${filler(100)}## Notes\n\n${filler(100)}`, 'Ada.md': '# Ada\n' })
  await note('Plan.map').click()
  await row('#Notes').click()
  await expect(page.getByRole('button', { name: 'View: Code' })).toBeVisible()
  await expectAtTop('## Notes')
  await note('Ada').click()
  await expect(opened()).toHaveText('Ada')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('button', { name: 'View: Code' })).toBeVisible()
  await expectAtTop('## Notes')
})
