import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Lists, tables and task boxes in the Live and Reading views.

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const LONG = 'and some more words that carry on until the line has to wrap, because it is much longer than the window is wide, and then a little further'
const filler = (n: number): string => Array.from({ length: n }, (_, i) => `Line ${i} of the text.\n\n`).join('')
const TABLE = '| Name | Year |\n| :--- | ---: |\n| Ada | 1815 |\n| Grace | 1906 |'

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

async function launch(notes: Record<string, string>): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-tables-'))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  mkdirSync(vault)
  for (const [path, content] of Object.entries(notes)) writeFileSync(join(vault, path), content)
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: profile }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
  await app.evaluate(({ dialog, shell }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    shell.openExternal = async (url: string) => { Object.assign(globalThis, { openedUrl: url }) }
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
const opened = () => page.locator('.tree-file.active .tree-name')
const scroller = () => page.locator('.note-pane .cm-scroller')
const line = (text: string) => page.locator('.note-pane .cm-line', { hasText: text }).first()
const table = () => page.locator('.note-pane .cm-table')
const cell = (text: string) => table().locator('th, td').filter({ hasText: text }).first()
const boxes = () => page.locator('.note-pane').getByRole('checkbox')
const source = () => page.locator('.note-pane .cm-line').filter({ hasText: /^\s*\|/ })
const openedUrl = () => app.evaluate(() => (globalThis as { openedUrl?: string }).openedUrl)

async function open(name: string): Promise<void> {
  await page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}●?$`) }).click()
  await expect(opened()).toHaveText(name)
}
async function view(name: string): Promise<void> {
  await page.getByRole('button', { name: /^View: / }).click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(page.getByRole('button', { name: `View: ${name}` })).toBeVisible()
}
async function save(): Promise<void> {
  await page.keyboard.press(`${MOD}+s`)
  await expect(page).not.toHaveTitle(/●/)
}
/** What the cells of a table say and how they are aligned. */
const cells = (tables: Locator) => tables.first().locator('th, td').evaluateAll((all) =>
  all.map((el) => [el.textContent, getComputedStyle(el).textAlign, el.querySelector('strong, code, a')?.tagName]))

/** What a copy would put on the clipboard. The real clipboard stays as it is. */
const copied = () => page.evaluate(() => {
  const clipboardData = new DataTransfer()
  const node = getSelection()!.focusNode!
  const target = node instanceof Element ? node : node.parentElement!
  target.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }))
  return clipboardData.getData('text/plain')
})

for (const mode of ['Live preview', 'Reading']) {
  test(`a table in ${mode} is the one print shows, and its links open`, async () => {
    await launch({
      'Note.md': `# Note\n\n| Left | Right | Middle |\n| :--- | ---: | :---: |\n` +
        `| [[Ada#Early life\\|Ada]] | **1815** | \`code\` |\n| [web](https://example.org/a) | [ref][r] | a \\| b |\n` +
        `| <img src=x onerror=alert(1)> | ![far](https://example.org/x.png) | [[Nobody]] |\n\n[r]: https://example.org/ref\n`,
      'Ada.md': `# Ada\n\n${filler(40)}## Early life\n\n${filler(40)}`
    })
    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    await open('Note')
    await view(mode)
    await expect(table()).toHaveCount(1)
    const shown = await cells(table())
    expect(shown.slice(0, 6)).toEqual([
      ['Left', 'left', undefined], ['Right', 'right', undefined], ['Middle', 'center', undefined],
      ['Ada', 'left', 'A'], ['1815', 'right', 'STRONG'], ['code', 'center', 'CODE']
    ])
    expect(shown[8][0]).toBe('a | b')

    // Markup is text, and a picture from elsewhere is its description.
    await expect(cell('onerror')).toHaveText('<img src=x onerror=alert(1)>')
    await expect(cell('far')).toHaveText('far')
    await expect(table().locator('img, script')).toHaveCount(0)
    expect(requests.filter((url) => url.includes('example.org'))).toEqual([])
    await expect(table().locator('a.is-ghost')).toHaveText('Nobody')

    // Ask for a print and keep what it would put on paper.
    await page.evaluate(() => {
      window.print = () => { document.body.append(Object.assign(document.createElement('div'),
        { id: 'printed', innerHTML: document.querySelector('.print-reader')!.innerHTML, className: 'md-rendered' })) }
    })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'print'))
    await expect(page.locator('#printed table')).toHaveCount(1)
    const printed = await cells(page.locator('#printed table'))
    // Print keeps the remote picture's empty frame. The words and layout agree.
    printed[10][0] = 'far'
    expect(printed).toEqual(shown)
    await page.locator('#printed').evaluate((el) => el.remove())

    await cell('web').getByRole('link').click()
    await expect.poll(openedUrl).toBe('https://example.org/a')
    await cell('ref').getByRole('link').click()
    await expect.poll(openedUrl).toBe('https://example.org/ref')
    if (mode === 'Reading') await cell('Ada').getByRole('link').press('Enter')
    else await cell('Ada').getByRole('link').click()
    await expect(opened()).toHaveText('Ada')
    await expect(line('Early life')).toBeInViewport()
  })
}

test('a wide table scrolls inside itself and does not widen the note', async () => {
  const row = (text: string): string => `| ${Array.from({ length: 20 }, (_, i) => `${text}${i}`).join(' | ')} |\n`
  await launch({ 'Wide.md': `Before\n\n${row('Heading')}${row('---').replace(/\d/g, '')}${row('something')}\nAfter\n` })
  await open('Wide')
  for (const mode of ['Live preview', 'Reading']) {
    await view(mode)
    await expect(table()).toHaveCount(1)
    const size = await scroller().evaluate((el) => {
      const frame = el.querySelector('.cm-table')!
      frame.scrollLeft = 200
      return {
        note: el.scrollWidth - el.clientWidth,
        table: frame.scrollWidth - frame.clientWidth,
        moved: frame.scrollLeft,
        inside: frame.getBoundingClientRect().right <= el.getBoundingClientRect().right
      }
    })
    expect(size.note).toBe(0)
    expect(size.table).toBeGreaterThan(200)
    expect(size.moved).toBe(200)
    expect(size.inside).toBe(true)
    // Words stay whole: each heading is one line high.
    expect((await cell('Heading19').boundingBox())!.height).toBeLessThan(50)
  }
})

test('in Live a table shows its text while the cursor is in it', async () => {
  await launch({ 'Note.md': `Above\n\n${TABLE}\n\nBelow\n` })
  await open('Note')
  // A click in a cell puts the cursor before the text of that cell.
  await cell('1906').click()
  await expect(table()).toHaveCount(0)
  await expect(source()).toHaveCount(4)
  await page.keyboard.insertText('c. ')
  await expect(source().last()).toHaveText('| Grace | c. 1906 |')
  await line('Below').click()
  await expect(cell('c. 1906')).toBeVisible()
  await save()
  expect(disk('Note.md')).toBe(`Above\n\n${TABLE.replace('1906', 'c. 1906')}\n\nBelow\n`)
})

test('in Live a click on a cell never puts the cursor in the text of another cell', async () => {
  const text = `Above\n\n| Name | Year |\n| --- | --- |\n| a\\\\|b | c |\n| Grace |\nAlice\n\nBelow\n`
  await launch({ 'Note.md': text })
  await open('Note')
  const row = (name: string) => table().locator('tr', { hasText: name })
  await cell('c').click()
  await page.keyboard.insertText('1')
  await line('Below').click()
  await expect(row('a|b').locator('td').last()).toHaveText('1c')

  // The row ends with a bar, so there is a place for its second cell.
  await row('Grace').locator('td').last().click()
  await page.keyboard.insertText(' 1906')
  await line('Below').click()
  await expect(row('Grace').locator('td').last()).toHaveText('1906')

  // This one has no place for a second cell, so the cursor stays where it was.
  await row('Alice').locator('td').last().click()
  await expect(table()).toHaveCount(1)
  await page.keyboard.press('End')
  await page.keyboard.insertText('!')
  await save()
  expect(disk('Note.md')).toBe(text.replace('| c |', '| 1c |').replace('| Grace |', '| Grace | 1906').replace('Below', 'Below!'))
})

test('a code line under a table stays on the screen', async () => {
  await launch({ 'Note.md': `Above\n\n${TABLE}\n\nMiddle\n\n${TABLE}\n    KEEP | LITERAL | GONE\n\nBelow\n` })
  await open('Note')
  for (const mode of ['Live preview', 'Reading']) {
    await view(mode)
    await expect(table()).toHaveCount(1)
    await expect(line('KEEP')).toHaveText('    KEEP | LITERAL | GONE')
  }
})

test('in Live the arrow keys go into a table, through it and past it', async () => {
  await launch({ 'Note.md': `Above\n\n${TABLE.replace('Ada', '[[Ada]]')}\n\nBelow\n` })
  await open('Note')
  const at = page.locator('.note-pane .cm-activeLine')
  await line('Above').click()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await expect(table()).toHaveCount(1)
  for (const text of ['| Name | Year |', '| :--- | ---: |', '| [[Ada]] | 1815 |', '| Grace | 1906 |']) {
    await page.keyboard.press('ArrowDown')
    await expect(at).toHaveText(text)
  }
  await page.keyboard.press('ArrowDown')
  await expect(table()).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await expect(at).toHaveText('Below')

  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(at).toHaveText('| Grace | 1906 |')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp')
  await expect(table()).toHaveCount(1)
  await page.keyboard.press('ArrowUp')
  await expect(at).toHaveText('Above')

  // Left and right go in as well.
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await expect(at).toHaveText('| Name | Year |')

  // Tab leaves the note and does not stop at a link in a table.
  await line('Below').click()
  await expect(cell('Ada').getByRole('link')).toBeVisible()
  await line('Above').click()
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !document.activeElement!.closest('.cm-content'))).toBe(true)
})

test('find in Live opens the table that holds the match', async () => {
  await launch({ 'Note.md': `Above\n\n${TABLE}\n\nBelow\n` })
  await open('Note')
  await line('Above').click()
  await page.keyboard.press(`${MOD}+f`)
  await page.locator('.cm-search input[name="search"]').pressSequentially('1906')
  await page.keyboard.press('Enter')
  await expect(source()).toHaveCount(4)
  await expect(page.locator('.cm-searchMatch-selected')).toHaveText('1906')
})

test('a picture in a table opens the right placement of that picture', async () => {
  const id = 'a'.repeat(64)
  const image = `![Chart](figures/${id}.png)`
  await launch({ 'Note.md': `Above ${image}\n\n| Picture |\n| - |\n| ${image} |\n\nBelow\n` })
  await app.evaluate(({ ipcMain }, id) => {
    ipcMain.removeHandler('distill:figures')
    ipcMain.handle('distill:figures', () => ['Page 1', 'Page 2'].map((location) => ({ id, ext: 'png', label: 'Chart', location })))
  }, id)
  await open('Note')
  for (const mode of ['Live preview', 'Reading']) {
    await view(mode)
    await table().locator('img').click()
    await expect(page.getByRole('dialog')).toContainText('Page 2')
    await page.getByRole('button', { name: 'Close figure' }).click()
    await page.locator('.cm-source-figure').click()
    await expect(page.getByRole('dialog')).toContainText('Page 1')
    await page.getByRole('button', { name: 'Close figure' }).click()
    await expect(table()).toHaveCount(1)
  }
})

/** The left edge of each row of text in a line, without its list marks. */
const rows = (of: Locator): Promise<number[]> => of.evaluate((el) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  const lefts = new Map<number, number>()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement!.closest('.cm-list-mark, .cm-list-source')) continue
    range.selectNodeContents(node)
    for (const box of range.getClientRects()) {
      const y = Math.round(box.bottom / 8)
      lefts.set(y, Math.min(lefts.get(y) ?? Infinity, Math.round(box.left)))
    }
  }
  return [...lefts.values()]
})

test('lists show bullets and numbers, and wrapped lines line up at any depth', async () => {
  await launch({
    'Lists.md': `# Lists\n\n- one ${LONG}\n  - two ${LONG}\n    - three ${LONG}\n      - four ${LONG}\n` +
      `        continued ${LONG}\n\n7. seven ${LONG}\n7. eight ${LONG}\n\n   second ${LONG}\n\n> - quoted ${LONG}\n`
  })
  await open('Lists')
  for (const mode of ['Live preview', 'Reading']) {
    await view(mode)
    const left: Record<string, number> = {}
    for (const text of ['one', 'two', 'three', 'four', 'continued', 'seven', 'eight', 'second', 'quoted']) {
      const item = page.locator('.note-pane .cm-list-line', { hasText: `${text} and some` })
      await item.scrollIntoViewIfNeeded()
      const lefts = await rows(item)
      expect(lefts.length, text).toBeGreaterThan(1)
      if (text !== 'quoted') expect(Math.max(...lefts) - Math.min(...lefts), text).toBeLessThanOrEqual(1)
      else expect(Math.abs(lefts[1] - lefts[lefts.length - 1])).toBeLessThanOrEqual(1)
      left[text] = lefts[lefts.length - 1]
    }
    expect(left.two).toBeGreaterThan(left.one)
    expect(left.three).toBeGreaterThan(left.two)
    expect(left.four).toBeGreaterThan(left.three)
    expect(left.continued).toBe(left.four)
    expect(left.second).toBe(left.eight)
    await expect(line('one and').locator('.cm-list-mark')).toHaveText('•')
    await expect(line('eight and').locator('.cm-list-mark')).toHaveText('8.')
  }
})

test('in Live the marks of a list item are easy to edit', async () => {
  await launch({ 'Note.md': 'Top\n\n- one\n- two\n' })
  await open('Note')
  const two = line('two')
  await two.click()
  await page.keyboard.press('End')
  await expect(two).toHaveText('•two')
  const before = await rows(two)
  // Going to the start of the item shows what is there, and the text stays put.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft')
  await expect(two).toHaveText('- two')
  expect(await rows(two)).toEqual(before)
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText('1. ')
  await page.keyboard.press('End')
  await expect(two).toHaveText('1.two')
  await save()
  expect(disk('Note.md')).toBe('Top\n\n- one\n1. two\n')
})

test('in Live a task box changes one character, marks the note unsaved and can be undone', async () => {
  const text = `${filler(30)}- [ ] first\n* [x]  second **task**\n  1. [X] third\n\n[ ] not a task\n\n${filler(30)}`
  await launch({ 'Tasks.md': text })
  await open('Tasks')
  await scroller().evaluate((el) => { el.scrollTop = 1200 })
  await expect(boxes()).toHaveCount(3)
  await expect(page.getByRole('checkbox', { name: 'first' })).not.toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'third' })).toBeChecked()
  const top = await scroller().evaluate((el) => el.scrollTop)

  await page.getByRole('checkbox', { name: 'first' }).click()
  await expect(page.getByRole('checkbox', { name: 'first' })).toBeChecked()
  await expect(page).toHaveTitle(/●/)
  await save()
  expect(disk('Tasks.md')).toBe(text.replace('[ ] first', '[x] first'))

  await boxes().nth(1).click()
  await expect(boxes().nth(1)).not.toBeChecked()
  await save()
  expect(disk('Tasks.md')).toBe(text.replace('[ ] first', '[x] first').replace('[x]  second', '[ ]  second'))

  await page.keyboard.press(`${MOD}+z`)
  await expect(boxes().nth(1)).toBeChecked()
  await page.keyboard.press(`${MOD}+z`)
  await expect(page.getByRole('checkbox', { name: 'first' })).not.toBeChecked()
  await save()
  expect(disk('Tasks.md')).toBe(text)
  expect(Math.abs(await scroller().evaluate((el) => el.scrollTop) - top)).toBeLessThan(5)
})

test('in Live only a real task has a box, and a click changes that task', async () => {
  const text = 'Top\n\n- [x](https://example.org) read\n\n  [ ] check\n- [ ] [x](https://example.org) both\n'
  await launch({ 'Tasks.md': text })
  await open('Tasks')
  await expect(boxes()).toHaveCount(1)
  await boxes().click()
  await expect(boxes()).toBeChecked()
  await save()
  expect(disk('Tasks.md')).toBe(text.replace('- [ ] [x]', '- [x] [x]'))
})

test('in Reading task boxes show their state and do not react', async () => {
  const text = 'Top\n\n- [ ] first\n- [x] second\n'
  await launch({ 'Tasks.md': text })
  await open('Tasks')
  await view('Reading')
  await expect(boxes()).toHaveCount(2)
  await expect(boxes().first()).toBeDisabled()
  await expect(boxes().last()).toBeChecked()
  await boxes().first().click({ force: true })
  await line('first').click()
  await page.keyboard.press('Space')
  await expect(boxes().first()).not.toBeChecked()
  await expect(page).not.toHaveTitle(/●/)
  expect(disk('Tasks.md')).toBe(text)
})

test('copying a part of a table gives its text, and a table in a quote keeps its marks', async () => {
  const quoted = '> | Red fox |\n> | --- |'
  await launch({ 'Note.md': `Above\n\n${quoted}\n\nBelow\n` })
  await open('Note')
  await view('Reading')
  /** Select from one letter of the only cell to another. */
  const select = (from: number, to: number) => cell('Red fox').evaluate((el, [from, to]) => {
    getSelection()!.setBaseAndExtent(el.firstChild!, from, el.firstChild!, to)
  }, [from, to])
  // An empty answer leaves the copy to the browser, which takes what is selected.
  for (const [from, to] of [[0, 3], [4, 7], [1, 7], [0, 6]]) {
    await select(from, to)
    expect(await copied()).toBe('')
  }
  await select(0, 7)
  expect(await copied()).toBe(quoted)
})

test('copying from Reading gives the Markdown, and some cells of a table give their text', async () => {
  await launch({ 'Note.md': `Above\n\n- [x] done\n\n${TABLE}\n\nBelow\n` })
  await open('Note')
  await view('Reading')
  await expect(table()).toHaveCount(1)
  const drag = async (from: Locator, to: Locator): Promise<void> => {
    const a = (await from.boundingBox())!
    const b = (await to.boundingBox())!
    await page.mouse.move(a.x + 8, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 })
    await page.mouse.move(b.x + b.width - 2, b.y + b.height / 2)
    await page.mouse.up()
  }
  await drag(line('Above'), line('Below'))
  await expect.poll(copied).toContain(`- [x] done\n\n${TABLE}\n\n`)

  await cell('Ada').dblclick()
  await expect.poll(async () => (await copied()) || page.evaluate(() => getSelection()!.toString())).toBe('Ada')
  await drag(cell('Name'), cell('1906'))
  await expect.poll(copied).toBe(TABLE)
})

/** The line is at the top of the editor, not merely somewhere in view. */
async function expectAtTop(text: string): Promise<void> {
  await expect.poll(async () => {
    const box = await line(text).boundingBox()
    const pane = await scroller().boundingBox()
    return box && pane ? Math.abs(box.y - pane.y) < 40 : null
  }).toBe(true)
}

for (const mode of ['Live preview', 'Reading']) {
  test(`jumps and Back land in the right place below tables in ${mode}`, async () => {
    // The tables are much taller than their text, and their height is not known
    // until they are drawn.
    const tall = `| a | b | c |\n| - | - | - |\n${`| ${LONG} | ${LONG} | ${LONG} |\n`.repeat(6)}\n`
    const parts = Array.from({ length: 12 }, (_, i) => `## Part ${i}\n\n${tall}${filler(4)}`).join('')
    const rowText = '| Row 20 | the cited words |'
    const cited = `# Cited\n\n${tall}| Row | Text |\n| - | - |\n${Array.from({ length: 40 }, (_, i) => `| Row ${i} | ${i === 20 ? 'the cited words' : LONG} |\n`).join('')}\nEnd\n`
    const from = cited.indexOf(rowText) + rowText.indexOf('the cited')
    await launch({
      'Long.md': parts,
      'Cited.md': cited,
      'Claim.md': `---\nkind: claim\nsource: Cited.md\ncite:\n  - chunk: 1\n    span: ${from}-${from + 15}\n    where: "Row 20"\n    quote: "the cited words"\n---\n# Claim\n\nsource:: [[Cited]]\n`
    })
    await open('Long')
    await view(mode)
    const heading = (i: number) => page.locator('.heading-link').nth(i)
    await heading(9).click()
    await expectAtTop('Part 9')
    await heading(3).click()
    await expectAtTop('Part 3')
    await heading(9).click()
    await expectAtTop('Part 9')

    await open('Claim')
    await page.locator('button.source-cite').click()
    await expect(opened()).toHaveText('Cited')
    if (mode === 'Reading') {
      await expect(table().locator('tr.is-selected')).toHaveText(/^\s*Row 20\s*the cited words\s*$/)
      await expect(table().locator('tr.is-selected')).toBeInViewport()
    } else await expect(line(rowText)).toBeInViewport()

    for (const name of ['Claim', 'Long']) {
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await expect(opened()).toHaveText(name)
    }
    await expectAtTop('Part 9')
  })
}

test('typing in a long note never turns its tables back into text', async () => {
  test.setTimeout(20_000)
  const part = (i: number): string => `## Part ${i}\n\n${TABLE}\n\n- item ${i}\n\n${filler(45)}`
  await launch({ 'Long.md': `Start\n\n${Array.from({ length: 60 }, (_, i) => part(i)).join('')}` })
  await open('Long')
  await expect(page.locator('.heading-link')).toHaveCount(60)
  await line('Start').click()
  await page.keyboard.press('End')
  await expect(table()).not.toHaveCount(0)
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { seen })
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('.note-pane .cm-line')) {
        if (el.textContent!.startsWith('|')) seen.push(el.textContent!)
      }
    }).observe(document.querySelector('.note-pane .cm-content')!, { childList: true, subtree: true, characterData: true })
  })
  for (const key of [...'some words', 'Enter', 'Enter', '`', '`', ...'more']) await page.keyboard.press(key)
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([])
  await expect(table()).not.toHaveCount(0)
})
