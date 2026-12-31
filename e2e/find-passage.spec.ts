import { test, expect, launchElectron, expectElectronExit } from './electron'
import { passageText } from './passage'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// A search result and a citation in Ask open at their passage, and Back returns
// to the results and to the answer.

const CLOCK = 'Line 149 of the note.\nThen a brass cogwheel turned twice and the clock struck.'
const FILLER = Array.from({ length: 150 }, (_, i) => `Line ${i} of the note.`).join('\n\n')

let app: ElectronApplication
let closed = false
let page: Page
let work: string
let vault: string

function write(path: string, content: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true })
  writeFileSync(join(vault, path), content)
}

async function launch(notes: Record<string, string>, answerDelay = 0): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-passage-'))
  vault = join(work, 'vault')
  const profile = join(work, 'profile')
  mkdirSync(profile)
  writeFileSync(join(profile, 'settings.toml'), '[talk.chat]\nprovider = "anthropic"\nmodel = "claude-test"\n')
  for (const [path, content] of Object.entries(notes)) write(path, content)
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: profile, NODEBOOK_E2E_CHAT_DELAY_MS: String(answerDelay) }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
  await page.evaluate(() => { (window as unknown as Record<string, unknown>).__NODEBOOK_FAKE_EMBED__ = true })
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

const note = (name: string) => page.locator('.tree-file').filter({ hasText: new RegExp(`^${name}$`) })
const editor = () => page.locator('.note-content .cm-content')
const marked = () => page.locator('.note-content mark.cm-passage')
const problem = () => page.getByRole('alert')
const back = () => page.getByRole('button', { name: 'Back', exact: true })
const forward = () => page.getByRole('button', { name: 'Forward', exact: true })
const search = () => page.locator('.search-box')
const hits = () => page.locator('.search-result-title')
const hit = (title: string) => page.locator('.search-hit').filter({ has: page.locator('.search-result-title', { hasText: title }) })
const selected = (): Promise<string> => page.evaluate(() => window.getSelection()!.toString())
/** The highlight is no selection, which a key press would replace. */
async function expectPassage(words: string): Promise<void> {
  await expect(marked().first()).toBeInViewport()
  await expect.poll(() => passageText(page)).toBe(words)
  expect(await selected()).toBe('')
}
async function view(name: string): Promise<void> {
  await page.getByRole('button', { name: /^View:/ }).click()
  await page.getByRole('menuitemradio', { name }).click()
}
const menu = (command: string): Promise<void> => app.evaluate(({ BrowserWindow }, command) =>
  BrowserWindow.getAllWindows()[0].webContents.send('menu:command', command), command)
/** Keeps answers back until `answerNow`, however slow the machine is. */
const holdAnswers = (): Promise<void> => app.evaluate(({ ipcMain }) => {
  const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
  const ask = handlers.get('talk:ask')!
  const held = new Promise<void>((resolve) => { Object.assign(globalThis, { answerNow: resolve }) })
  handlers.set('talk:ask', async (...args) => {
    const result = await ask(...args)
    Object.assign(globalThis, { answerReady: true })
    await held
    return result
  })
})
const answerNow = (): Promise<void> => app.evaluate(() => (globalThis as unknown as { answerNow: () => void }).answerNow())
const answer = () => page.locator('.ask-answer-rendered')

async function open(name: string): Promise<void> {
  await note(name).click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText(name)
  await expect(page.locator('.editor-pane')).not.toHaveAttribute('inert')
}

async function askFor(question: string): Promise<void> {
  await page.locator('.ask-open-btn').click()
  await page.locator('.ask-input').fill(question)
  await page.locator('.ask-send').click()
}

test('a search result opens at its passage in every view, and Back keeps the results', async () => {
  await launch({
    'Start.md': '# Start\n\nThe word cogwheel is here too.\n',
    'Machine.md': `# Machine\n\n${FILLER}\n\nThen a brass cogwheel turned twice and the clock struck.\n\n${FILLER}\n`,
    'Parts.md': `# Cogwheel parts\n\n${FILLER}\n`
  })
  await open('Start')
  await search().fill('cogwheel')
  await expect(hits()).toHaveCount(3)
  const order = await hits().allTextContents()
  await hit('Machine').click()
  await expectPassage(CLOCK)
  await expect(problem()).toHaveCount(0)

  await back().click()
  await expect(editor()).toContainText('here too')
  await expect(search()).toHaveValue('cogwheel')
  expect(await hits().allTextContents()).toEqual(order)
  // The mark is on the note on screen, which is in the results too.
  await expect(page.locator('.search-results li.active .search-result-title')).toHaveText('Start')
  await forward().click()
  await expect(page.locator('.search-results li.active .search-result-title')).toHaveText('Machine')

  // Only the title of this one has the word.
  await hit('Cogwheel parts').click()
  await expect(editor()).toContainText('Cogwheel parts')
  await expect(marked()).toHaveCount(0)
  await expect(problem()).toHaveCount(0)

  for (const mode of ['Reading', 'Code']) {
    await view(mode)
    await hit('Machine').click()
    await expectPassage(CLOCK)
  }
})

test('a match by meaning opens at the matching part', async () => {
  await launch({
    'Machine.md': `# Machine\n\n${FILLER}\n\n## Clocks\n\nBrass cogwheel escapement.\n\n## Boats\n\n${FILLER}\n`,
    'Other.md': '# Other\n\nSomething else.\n'
  })
  await page.locator('.talk-cta').click()
  await page.locator('.talk-enable').click()
  await expect(page.locator('.talk-status .talk-on')).toBeVisible({ timeout: 9000 })
  // No note has every word, so the word search finds nothing.
  await search().fill('brass cogwheel escapement zebra')
  await expect(hit('Machine')).toContainText('Brass cogwheel escapement.')
  await hit('Machine').click()
  await expectPassage('Brass cogwheel escapement.')
})

test('text that changed or appears twice is reported, not marked', async () => {
  await launch({
    'Changed.md': `# Changed\n\n${FILLER}\n\nThe walnut desk stood by the window.\n`,
    'Twice.md': `# Twice\n\n${FILLER}\n\n${`They say that the old table is made of oak and is in the hall.\n\n`.repeat(3)}`
  })
  await search().fill('walnut')
  await expect(hits()).toHaveText(['Changed'])
  write('Changed.md', `# Changed\n\n${FILLER}\n\nThe desk was sold.\n`)
  await hit('Changed').click()
  await expect(problem()).toContainText('Couldn’t find this passage in “Changed”')
  await expect(editor()).toContainText('Changed')
  await expect(marked()).toHaveCount(0)

  await search().fill('oak')
  await hit('Twice').click()
  await expect(problem()).toContainText('in more than one place')
  await expect(editor()).toContainText('Twice')
  await expect(marked()).toHaveCount(0)
})

test('unsaved text, Windows line ends and an outline map all lead to the right words', async () => {
  await launch({
    'Windows.md': `# Windows\n\n${FILLER}\n\nA brass cogwheel turned.\n\nThe end.\n`.replaceAll('\n', '\r\n'),
    'Plan.map.md': '# Plan\n\n- [[Windows]]\n- a cogwheel branch\n'
  })
  await open('Windows')
  await editor().locator('.cm-line').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' and many more words that the index has not read')
  await search().fill('cogwheel')
  await hit('Windows').click()
  // Each \r\n in the file is one character in the editor.
  await expectPassage('of the note.\nLine 149 of the note.\nA brass cogwheel turned.\nThe end.')
  expect(readFileSync(join(vault, 'Windows.md'), 'utf8')).toContain('has not read\r\n')

  await hit('Plan').click()
  await expect(editor()).toContainText('cogwheel branch')
  await expect(marked().first()).toBeVisible()
  await search().fill('plan')
  await hit('Plan').click()
  await expect(page.locator('.map-view')).toBeVisible()
})

test('Back returns to the answer in Ask, which is kept until another vault opens', async () => {
  await launch({
    'Start.md': '# Start\n',
    'Beta.md': `# Beta\n\n${FILLER}\n\n## Release\n\nThe Betaquartz release is in May. See [[Start]].\n`
  })
  // Count what reaches the model's handler.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
    const ask = handlers.get('talk:ask')!
    Object.assign(globalThis, { asks: 0 })
    handlers.set('talk:ask', (...args) => {
      (globalThis as unknown as { asks: number }).asks++
      return ask(...args)
    })
  })
  const asks = (): Promise<number> => app.evaluate(() => (globalThis as unknown as { asks: number }).asks)
  await open('Start')
  // A long question makes the answer scroll.
  const question = `Betaquartz ${'zyx '.repeat(2500)}`.trim()
  await askFor(question)
  await expect(answer()).toContainText('Based on your notes')
  const body = page.locator('.ask-body')
  await answer().locator('.ask-citation').scrollIntoViewIfNeeded()
  const top = await body.evaluate((el) => el.scrollTop)
  expect(top).toBeGreaterThan(100)
  const text = await body.innerText()

  await answer().locator('.ask-citation').click()
  await expect(page.locator('.ask-pane')).toHaveCount(0)
  await expect(marked().first()).toBeInViewport()
  expect(await passageText(page)).toContain('Betaquartz release')

  const expectAnswer = async (): Promise<void> => {
    await expect(answer()).toContainText('Based on your notes')
    expect(await body.innerText()).toBe(text)
    await expect(page.locator('.ask-input')).toHaveValue(question)
    expect(Math.abs(await body.evaluate((el) => el.scrollTop) - top)).toBeLessThan(3)
    expect(await asks()).toBe(1)
  }
  await back().click()
  await expectAnswer()
  await forward().click()
  await expect(editor()).toContainText('Betaquartz')
  await page.getByRole('button', { name: '← Back to Ask' }).click()
  await expectAnswer()
  // The next step back is the note Ask was opened over.
  await back().click()
  await expect(editor()).toContainText('Start')
  await expect(back()).toBeDisabled()

  await page.locator('.ask-open-btn').click()
  await expectAnswer()
  await page.locator('.ask-pane').getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('.ask-open-btn').click()
  await expectAnswer()

  const other = join(work, 'other')
  mkdirSync(other)
  writeFileSync(join(other, 'Elsewhere.md'), '# Elsewhere\n')
  await openVault(other)
  await expect(note('Elsewhere')).toBeVisible()
  await page.locator('.ask-open-btn').click()
  await expect(page.locator('.ask-input')).toHaveValue('')
  await expect(page.locator('.ask-question')).toHaveCount(0)
  await expect(answer()).toHaveCount(0)
})

test('citations follow a renamed note, and Back finds Ask past a deleted one', async () => {
  await launch({
    'Start.md': '# Start\n',
    'Beta.md': '# Release\n\nSee [[Start]]. The Betaquartz release is in May.\n',
    'Delta.md': '# Delta\n\nThe Deltaquartz release is in June.\n'
  })
  await askFor('Betaquartz')
  await answer().locator('.ask-citation').click()
  await expect(editor()).toContainText('Betaquartz')
  await note('Beta').click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename' }).click()
  await page.locator('.modal-input').fill('Gamma')
  await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(note('Gamma')).toBeVisible()
  await back().click()
  await expect(answer().locator('.ask-citation')).toHaveText('Gamma')
  await expect(page.locator('.ask-source').first()).toHaveText('Gamma')
  await answer().locator('.ask-citation').click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Gamma')
  await expect(marked().first()).toBeVisible()

  await open('Start')
  await askFor('Deltaquartz')
  await answer().locator('.ask-citation').click()
  await expect(editor()).toContainText('Deltaquartz')
  await open('Start')
  renameSync(join(vault, 'Delta.md'), join(work, 'Delta.md'))
  await expect(note('Delta')).toHaveCount(0)
  await back().click()
  await expect(answer()).toContainText('Based on your notes')
  await answer().locator('.ask-citation').click()
  await expect(problem()).toContainText('may have been moved or deleted')
  await expect(answer()).toContainText('Based on your notes')
})

test('an answer arrives while the reader is in a note, and Stop drops it', async () => {
  await launch({ 'Beta.md': '# Beta\n\nThe Betaquartz release is in May.\n' }, 1500)
  await askFor('Betaquartz')
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await open('Beta')
  await page.locator('.ask-open-btn').click()
  await expect(answer()).toContainText('Based on your notes')

  await page.locator('.ask-input').fill('Betaquartz again')
  await page.locator('.ask-send').click()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.ask-question')).toHaveCount(0)
  await expect(page.locator('.ask-input')).toHaveValue('Betaquartz again')
  // The stopped request neither blocks the next question nor answers it.
  await page.locator('.ask-input').fill('Betaquartz once more')
  await page.locator('.ask-send').click()
  await expect(answer()).toContainText('Betaquartz once more')
})

test('the keyboard goes through the results, and typing does not reach the note', async () => {
  const text = '# One\n\nThe brass cogwheel turned.\n'
  await launch({ 'One.md': text, 'Two.md': text.replace('One', 'Two').replace('turned', 'stopped') })
  // No note has been open in this vault.
  await search().fill('cogwheel')
  await expect(hits()).toHaveCount(2)
  const [first, second] = await hits().allTextContents()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.locator('.search-results li.active .search-result-title')).toHaveText(first)
  await expect(marked().last()).toBeVisible()
  await expect(hit(first)).toBeFocused()
  await page.keyboard.type('zzz')
  await page.keyboard.press('Backspace')
  await expect(marked().last()).toBeVisible()
  await expect(editor()).not.toContainText('zzz')

  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.locator('.search-results li.active .search-result-title')).toHaveText(second)
  await expect(editor()).toContainText(`# ${second}`)
  await expect(hit(second)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(hit(first)).toBeFocused()

  // Back and Forward leave the keyboard in the results, by a click and by the menu.
  const active = page.locator('.search-results li.active .search-result-title')
  for (const [step, title] of [[back, first], [forward, second]] as const) {
    await step().click()
    await expect(active).toHaveText(title)
    await expect(page.locator('.editor-pane')).not.toHaveAttribute('inert')
    await expect(hit(first)).toBeFocused()
  }
  await menu('go-back')
  await expect(active).toHaveText(first)
  await expect(page.locator('.editor-pane')).not.toHaveAttribute('inert')
  await page.keyboard.press('ArrowDown')
  await expect(hit(second)).toBeFocused()
  await page.keyboard.type('zzz')
  // A reader who is in the note stays in it.
  await editor().click()
  await forward().click()
  await expect(active).toHaveText(second)
  await expect(editor()).toBeFocused()
  expect(readFileSync(join(vault, 'One.md'), 'utf8')).toBe(text)
})

test('a citation puts the cursor before its passage, and an edit or Escape ends the highlight', async () => {
  const text = 'The Betaquartz release is in May.'
  await launch({ 'Beta.md': `# Beta\n\n${FILLER}\n\n## Release\n\n${text}\n` })
  await askFor('Betaquartz')
  await answer().locator('.ask-citation').click()
  await expectPassage(text)
  await expect(editor()).toBeFocused()
  // A click only moves the cursor.
  await editor().locator('.cm-line', { hasText: '## Release' }).click()
  await expectPassage(text)
  await page.keyboard.press('Escape')
  await expect(marked()).toHaveCount(0)

  // Reading view has no cursor, and the keyboard is on the page around the text.
  await view('Reading')
  await back().click()
  await answer().locator('.ask-citation').click()
  await expectPassage(text)
  await page.keyboard.press('Escape')
  await expect(marked()).toHaveCount(0)
  await view('Live preview')

  await back().click()
  await answer().locator('.ask-citation').click()
  await expectPassage(text)
  await page.keyboard.type('Yes. ')
  await expect(editor().locator('.cm-line', { hasText: 'Betaquartz' })).toHaveText(`Yes. ${text}`)
  await expect(marked()).toHaveCount(0)
})

test('a change on disk ends the highlight and keeps the place', async () => {
  const text = 'The Betaquartz release is in May.'
  const body = `${FILLER}\n\n## Release\n\n${text}\n\n## More\n\n${FILLER}\n`
  await launch({ 'Beta.md': `# Beta\n\n${body}` })
  const change = async (name: string): Promise<void> => {
    write('Beta.md', `# Beta ${name}\n\n${body}\n${name}\n`)
    // The first line is off screen, so go by the title of the outline.
    await expect(page.locator('.heading-link', { hasText: `Beta ${name}` })).toBeVisible()
    await expect(marked()).toHaveCount(0)
    await expect(editor().locator('.cm-line', { hasText: text })).toBeInViewport()
  }
  await search().fill('Betaquartz')
  await hit('Beta').click()
  await expect(marked().first()).toBeInViewport()
  await change('one')

  await askFor('Betaquartz')
  await answer().locator('.ask-citation').click()
  await expectPassage(text)
  await change('two')
})

test('a passage inside a table, a list of notes, a map or code can be seen', async () => {
  const block = (kind: string, ...lines: string[]): string => ['```' + kind, ...lines, '```'].join('\n')
  const long = (word: string): string => `${'one two three '.repeat(8)}${word} ${'four five six '.repeat(8)}`.trim()
  const notes = {
    'Table.md': `${FILLER}\n\n| Part | Metal |\n| --- | --- |\n| ring | gold |\n| bolt | qxtable |\n| pin | iron |`,
    'List.md': `${FILLER}\n\n${block('list', 'qxlist::')}`,
    'Map.md': `${FILLER}\n\n${block('map', 'note: [[Qxmap]]')}`,
    'Code.md': `${FILLER}\n\n${block('js', 'const qxcode = 1')}`,
    'Fence.md': `${FILLER}\n\n${block('qxfence', 'a b c d e f g h i j k l m n')}`,
    'Link.md': `${FILLER}\n\nSee [[Qxlink|the other one]].`,
    // The passage is only a part of these.
    'Label.md': `${FILLER}\n\nSee [${long('qxlabel')}](https://example.com) and more.`,
    'Alias.md': `${FILLER}\n\nSee [[Other|${long('qxalias')}]] and more.`
  }
  await launch(Object.fromEntries(Object.entries(notes).map(([path, text]) => [path, `# Note\n\n${text}\n\n${FILLER}\n`])))
  const show = async (word: string): Promise<void> => {
    await search().fill(word)
    await expect(hits()).toHaveCount(1)
    await page.locator('.search-hit').click()
    await expect(page.locator('.search-results li.active')).toHaveCount(1)
  }
  const drawn = page.locator('.note-content .is-passage')
  await show('qxtable')
  await view('Reading')
  await expect(drawn.filter({ hasText: 'qxtable' })).toBeInViewport()
  await expect(drawn.filter({ hasText: 'qxtable' })).toBeInViewport()
  await expect(drawn.filter({ hasText: 'qxtable' })).toHaveAttribute('aria-current', 'true')
  await show('qxlist')
  await expect(page.locator('.note-content .cm-note-list.is-passage')).toBeInViewport()
  await show('qxmap')
  await expect(page.locator('.note-content .cm-note-map .is-passage')).toBeInViewport()
  await show('qxcode')
  await expect(marked().filter({ hasText: 'qxcode' }).first()).toBeInViewport()
  await show('qxfence')
  // Reading hides the line with the language, and the code below it is marked too.
  await expect(marked().filter({ hasText: 'a b c' })).toBeInViewport()
  await show('qxlink')
  await expect(marked().locator('.cm-wikilink')).toHaveText('the other one')
  await expect(marked().locator('.cm-wikilink')).toBeInViewport()
  await expect(drawn).toHaveCount(0)
  await show('qxlabel')
  await expect(drawn.locator('.cm-md-link', { hasText: 'qxlabel' })).toBeInViewport()
  await show('qxalias')
  await expect(drawn.locator('.cm-wikilink', { hasText: 'qxalias' })).toBeInViewport()
  await expect(drawn).toHaveAttribute('aria-current', 'true')
  await page.locator('.note-content .cm-scroller').focus()
  await page.keyboard.press('Escape')
  await expect(drawn).toHaveCount(0)

  // In Live, a block that the passage starts in shows its text.
  await view('Live preview')
  for (const word of ['qxtable', 'qxlist', 'Qxmap', 'qxcode', 'qxfence', 'qxlabel', 'qxalias']) {
    await show(word)
    await expect(marked().filter({ hasText: word }).or(drawn).first()).toBeInViewport()
  }
})

test('an answer on its way follows a note renamed meanwhile', async () => {
  await launch({ 'Beta.md': '# Release\n\nThe Betaquartz release is in May.\n' })
  await holdAnswers()
  await askFor('Betaquartz')
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { answerReady?: boolean }).answerReady)).toBe(true)
  await note('Beta').click({ button: 'right' })
  await page.locator('.context-menu-item', { hasText: 'Rename' }).click()
  await page.locator('.modal-input').fill('Gamma')
  await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(note('Gamma')).toBeVisible()
  await answerNow()
  await answer().locator('.ask-citation').click()
  await expect(page.locator('.tree-file.active .tree-name')).toHaveText('Gamma')
  await expect(marked()).toBeVisible()
})

test('Forward leads to a citation in the note that was open before Ask', async () => {
  await launch({ 'Beta.md': `# Beta\n\n${FILLER}\n\n## Release\n\nThe Betaquartz release is in May.\n` })
  await open('Beta')
  await askFor('Betaquartz')
  await answer().locator('.ask-citation').click()
  await expect(marked()).toBeInViewport()
  await back().click()
  await expect(answer()).toBeVisible()
  await back().click()
  const cited = editor().locator('.cm-line', { hasText: 'Betaquartz' })
  await expect(editor()).toContainText('Line 3 ')
  await expect(cited).not.toBeInViewport()
  await forward().click()
  await expect(cited).toBeInViewport()
  await expect(forward()).toBeDisabled()
})

test('after a new question, Back leads to its answer only once', async () => {
  await launch({
    'Beta.md': '# Beta\n\nThe Betaquartz release is in May.\n',
    'Delta.md': '# Delta\n\nThe Deltaquartz release is in June.\n'
  })
  await askFor('Betaquartz')
  await answer().locator('.ask-citation').click()
  await expect(editor()).toContainText('Betaquartz')
  await askFor('Deltaquartz')
  await answer().locator('.ask-citation').click()
  await expect(editor()).toContainText('Deltaquartz')
  await back().click()
  await expect(answer()).toContainText('Deltaquartz')
  await back().click()
  await expect(editor()).toContainText('Betaquartz')
  await expect(back()).toBeDisabled()
})

test('another provider or none stops an answer on its way', async () => {
  await launch({ 'Beta.md': '# Beta\n\nThe Betaquartz release is in May.\n' })
  await app.evaluate(({ ipcMain }) => {
    ipcMain.on('talk:ask:cancel', () => { Object.assign(globalThis, { cancelled: true }) })
  })
  await holdAnswers()
  await askFor('Betaquartz')
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await menu('settings')
  await page.getByLabel('Who answers questions').selectOption('none')
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { cancelled?: boolean }).cancelled)).toBe(true)

  await page.getByLabel('Who answers questions').selectOption('anthropic')
  await page.locator('.ask-open-btn').click()
  await expect(page.locator('.ask-input')).toHaveValue('Betaquartz')
  await expect(page.locator('.ask-question')).toHaveCount(0)
})

test('Back to a map or to Ask leaves the keyboard in the results', async () => {
  await launch({
    'Start.md': '# Start\n\n[[One]]\n',
    'One.md': '# One\n\nThe brass cogwheel turned.\n',
    'Two.md': '# Two\n\nThe brass cogwheel stopped.\n'
  })
  await open('Start')
  const fromResults = async (shown: Locator): Promise<void> => {
    await expect(shown).toBeVisible()
    await search().fill('cogwheel')
    await expect(hits()).toHaveCount(2)
    const [first, second] = await hits().allTextContents()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(editor()).toContainText(`# ${first}`)
    await expect(page.locator('.editor-pane')).not.toHaveAttribute('inert')
    await back().click()
    await expect(shown).toBeVisible()
    await expect(page.locator('.editor-pane')).not.toHaveAttribute('inert')
    await expect(hit(first)).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(hit(second)).toBeFocused()
  }
  await page.locator('.graph-open-btn').click()
  await fromResults(page.locator('.graph-view'))
  await page.locator('.graph-close').click()

  await askFor('What did the cogwheel do?')
  await expect(answer()).toContainText('Based on your notes')
  await answer().locator('.ask-citation').first().click()
  await expect(page.locator('.ask-pane')).toHaveCount(0)
  await search().click()
  await menu('go-back')
  await expect(answer()).toBeVisible()
  await expect(search()).toBeFocused()
  // A reader who was in the note gets the question box.
  await forward().click()
  await expect(page.locator('.ask-pane')).toHaveCount(0)
  await editor().click()
  await menu('go-back')
  await expect(page.locator('.ask-input')).toBeFocused()
})

for (const mode of ['Live preview', 'Reading']) {
  test(`a passage below tall tables is on screen once they are drawn in ${mode}`, async () => {
    // Drawing the tables makes this note much shorter than its text.
    const row = `| ${'many words that wrap '.repeat(12)} `.repeat(3)
    const part = (i: number): string => `## Part ${i}\n\n| a | b | c |\n| - | - | - |\n${`${row}|\n`.repeat(6)}\n${i === 9 ? 'The qxneedle is here.\n\n' : ''}`
    await launch({ 'Tables.md': Array.from({ length: 12 }, (_, i) => part(i)).join(''), 'Other.md': 'Nothing here.\n' })
    await open('Other')
    await view(mode)
    await search().fill('qxneedle')
    await hit('Tables').click()
    await expect(page.locator('.heading-link')).toHaveCount(12)
    await expect(page.locator('.note-content table').first()).toBeAttached()
    // The fault was that the place was right first and lost when the tables came.
    await page.waitForTimeout(300)
    await expect(marked().filter({ hasText: 'qxneedle' })).toBeInViewport({ timeout: 1000 })
  })
}
