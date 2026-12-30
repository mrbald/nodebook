import { test, expect, launchElectron, expectElectronExit } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// A `map` code block holds an arranged map: *Keep this map* writes one, its card opens it.

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const notes: Record<string, string> = {
  'Ada.md': '# Ada\n\ncites:: [[Engine]]\n\n[[Babbage]] and [[Grace]].\n\nLast words,  with two spaces.\n\n\n',
  'Babbage.md': '# Babbage\n\n[[Engine]]\n',
  'Engine.md': '# Engine\n\n[[Punch cards]]\n',
  'Grace.md': '# Grace\n\n[[Babbage]] [[Compiler]]\n',
  'Punch cards.md': '# Punch cards\n\nText.\n',
  'Compiler.md': '# Compiler\n\nText.\n'
}

let app: ElectronApplication
let closed = true
let page: Page
let work: string
let vault: string

const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(vault, path)), { recursive: true })
  writeFileSync(join(vault, path), text)
}
const disk = (path: string): string => readFileSync(join(vault, path), 'utf8')

async function start(): Promise<void> {
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: join(work, 'profile') }
  })
  closed = false
  app.on('close', () => { closed = true })
  page = await app.firstWindow()
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vault)
  const open = page.getByRole('button', { name: 'Open vault', exact: true })
  await expect(open.or(tree('Ada')).first()).toBeVisible()
  if (await open.isVisible()) await open.click()
}

async function quit(): Promise<void> {
  if (closed) return
  expectElectronExit(app)
  const exited = app.waitForEvent('close')
  await app.evaluate(({ app }) => setImmediate(() => app.exit())).catch(() => {})
  await exited
}

async function launch(files: Record<string, string>): Promise<void> {
  work = mkdtempSync(join(tmpdir(), 'nodebook-keep-map-'))
  vault = join(work, 'vault')
  mkdirSync(join(work, 'profile'))
  for (const [path, content] of Object.entries(files)) write(path, content)
  await start()
}

test.afterEach(async () => {
  await quit()
  rmSync(work, { recursive: true, force: true })
})

const tree = (name: string) => page.locator('.tree-file', { hasText: name })
const canvas = () => page.getByRole('group', { name: 'Knowledge map notes' })
const node = (name: string) => canvas().getByRole('button', { name, exact: true })
const card = () => page.locator('.note-pane .cm-note-map')
const button = (name: string) => page.getByRole('button', { name, exact: true })
const settled = () => expect(canvas()).not.toHaveAttribute('aria-busy', 'true')

async function chooseLayout(name: string): Promise<void> {
  await page.getByTitle('Map layout').click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(page.getByTitle('Map layout')).toContainText(name)
  await settled()
}

async function drag(name: string, dx: number, dy: number): Promise<void> {
  const before = await node(name).getAttribute('transform')
  const box = (await node(name).locator('circle, rect').first().boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 4 })
  await page.mouse.up()
  await expect(node(name)).not.toHaveAttribute('transform', before!)
}

/** Where each note is on the map, to the tenth that a block keeps. */
const places = () => canvas().locator('.graph-node').evaluateAll((all) => Object.fromEntries(all.map((one) =>
  [one.getAttribute('aria-label')!, one.getAttribute('transform')!.match(/-?[\d.]+/g)!.slice(0, 2).map(Number)])))

async function expectPlaces(before: Awaited<ReturnType<typeof places>>): Promise<void> {
  await expect(async () => {
    const now = await places()
    expect(Object.keys(now).sort()).toEqual(Object.keys(before).sort())
    for (const [name, point] of Object.entries(before)) {
      expect(Math.hypot(now[name][0] - point[0], now[name][1] - point[1]), name).toBeLessThan(0.2)
    }
  }).toPass({ timeout: 5000 })
}

test('an arranged map comes back from its card, and can be written back', async () => {
  await launch(notes)
  await tree('Ada').click()
  await page.getByRole('button', { name: '⊹ Map' }).click()
  await settled()
  await button('Increase depth').click()
  await expect(node('Punch cards')).toBeVisible()
  await page.locator('.graph-legend-item', { hasText: 'cites' }).click()
  await chooseLayout('Radial')
  await node('Compiler').click({ button: 'right' })
  await expect(node('Compiler')).toHaveCount(0)
  await drag('Engine', 40, 30)
  await drag('Babbage', -30, 24)
  await node('Babbage').click()
  await page.getByRole('button', { name: /Pin/ }).click()
  const before = await places()

  await button('Keep this map').click()
  await expect(canvas()).toBeHidden()
  await expect(card()).toContainText('Map of Ada')
  await expect(card()).toContainText('Depth 2 · Radial layout · hidden link types: cites · 1 note hidden · 1 note moved · 1 note pinned')
  await page.keyboard.press(`${MOD}+s`)
  await expect.poll(() => disk('Ada.md')).toContain('```map')
  const kept = disk('Ada.md')
  const block = /```map\n[^`]*```\n/.exec(kept)![0]
  expect(block).toMatch(/^```map\nnote: \[\[Ada\]\]\ndepth: 2\nlayout: radial\nhide links: cites\nhide notes: \[\[Compiler\]\]\nplace: \[\[Engine\]\] \S+, \S+\npin: \[\[Babbage\]\] \S+, \S+\n```\n$/)
  // Nothing else in the note changed but the empty line the block brings.
  expect(kept.replace(/\n```map\n[^`]*```\n/, '')).toBe(notes['Ada.md'])

  // The map is still there behind the note, as after opening a note from it.
  await page.getByRole('button', { name: '← Back to map' }).click()
  await expectPlaces(before)

  await quit()
  await start()
  await tree('Ada').click()
  await card().getByRole('button', { name: 'Open map' }).click()
  await settled()
  await expect(page.getByTitle('Map layout')).toContainText('Radial')
  await expect(page.locator('.graph-depth')).toContainText('Depth 2')
  await expect(page.locator('.graph-legend-item.is-off')).toHaveText(['cites'])
  await expectPlaces(before)
  expect(disk('Ada.md')).toBe(kept)

  await page.locator('.graph-legend-item', { hasText: 'cites' }).click()
  await button('Update kept map').click()
  await expect(page.locator('.keep-map')).toContainText('Updated the map in “Ada”.')
  expect(disk('Ada.md')).toBe(kept.replace('hide links: cites\n', ''))

  // A second change goes into the same card. A new layout lets go of the places not pinned.
  await chooseLayout('Groups')
  await button('Update kept map').click()
  await expect.poll(() => disk('Ada.md')).toBe(
    kept.replace('hide links: cites\n', '').replace('radial', 'groups').replace(/place: .*\n/, ''))
  await button('✕ Close').click()
  await expect(card()).toContainText('Groups layout')

  // The layout of a kept map is not a choice for other maps.
  await page.getByRole('button', { name: '⊹ Map' }).click()
  await expect(page.getByTitle('Map layout')).toContainText('Radial')
  await expect(button('Update kept map')).toHaveCount(0)
})

test('a map of the whole vault goes into a new note, and a changed block is left alone', async () => {
  await launch(notes)
  await page.getByRole('button', { name: 'Whole vault map' }).click()
  await settled()
  await drag('Grace', 40, 30)
  const before = await places()
  await button('Keep this map').click()
  await page.locator('.modal input').fill('Overview')
  await page.keyboard.press('Enter')
  await expect(card()).toContainText('Map of the whole vault')
  expect(disk('Overview.md')).toMatch(/^# Overview\n\n```map\nplace: \[\[Grace\]\] \S+, \S+\n```\n$/)

  await card().getByRole('button', { name: 'Open map' }).click()
  await settled()
  await expectPlaces(before)
  await node('Grace').click({ button: 'right' })
  await button('Update kept map').click()
  await expect(page.locator('.keep-map')).toContainText('Updated the map in “Overview”.')
  // A slow machine draws late. The cursor has to be in place before the reader can type.
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (draw) => frame(() => setTimeout(() => draw(performance.now()), 300))
  })
  await button('✕ Close').click()
  // The block has a line more, and the cursor is still below it.
  await expect(card()).toContainText('1 note hidden')
  await page.locator('.note-pane .cm-content').focus()
  await page.keyboard.type('Below.')
  await expect(card()).toBeVisible()
  await page.keyboard.press(`${MOD}+s`)
  await expect.poll(() => disk('Overview.md')).toMatch(/\nhide notes: \[\[Grace\]\]\n(place: .*\n)?```\nBelow\.$/)

  await card().getByRole('button', { name: 'Open map' }).click()
  await settled()
  await node('Engine').click({ button: 'right' })
  const changed = '# Overview\n\n```map\nhide notes: [[Engine]]\n```\n'
  write('Overview.md', changed)
  await button('Update kept map').click()
  await expect(page.locator('.graph-view').getByRole('alert')).toContainText('has changed since you opened it')
  expect(disk('Overview.md')).toBe(changed)
})

test('a card names what it cannot find or read, and leaves other blocks alone', async () => {
  await launch({
    ...notes,
    'Kept.md': '# Kept\n\n```map\nnote: [[Ada]]\nplace: [[Nobody]] 10, 10\nzoom: 3\n```\n\n```map\nnote: [[Nowhere]]\n```\n\n- ```map\n  layout: tree\n  ```\n\nEnd\n'
  })
  await tree('Kept').click()
  await expect(card()).toHaveCount(2)
  await expect(card().first()).toContainText('No note has this name: Nobody')
  await expect(card().first()).toContainText('This map cannot read this line: zoom: 3')
  await expect(card().last()).toContainText('no note is called Nowhere')
  await expect(card().last().getByRole('button')).toHaveCount(0)
  // A note with the name arrives, and the card follows.
  write('Nowhere.md', '# Nowhere\n')
  await expect(card().last().getByRole('button', { name: 'Open map' })).toBeVisible()
  // In Live, a click on the card shows its text.
  await card().first().locator('.note-map-title').click()
  await expect(page.locator('.note-pane .cm-line', { hasText: 'zoom: 3' })).toBeVisible()
  await expect(card()).toHaveCount(1)
})

test('a map says which note is not on it, and never shows the whole vault instead', async () => {
  await launch({
    'Public.md': '# Public\n\n```map\nnote: [[Public]]\nexpand: [[Outline.map]]\n```\n\n```map\nnote: [[Outline.map]]\n```\n\nEnd\n',
    'Outline.map.md': '- One\n', 'Private.md': '# Private\n\n[[Payroll]]\n', 'Payroll.md': '# Payroll\n'
  })
  await tree('Public').click()
  await card().first().getByRole('button', { name: 'Open map' }).click()
  await settled()
  await expect(page.locator('.graph-toolbar').getByText('Not on this map: Outline.map.')).toBeVisible()
  await expect(node('Public')).toBeVisible()
  await expect(node('Private')).toHaveCount(0)
  await button('✕ Close').click()
  await card().last().getByRole('button', { name: 'Open map' }).click()
  await expect(page.locator('.graph-empty')).toHaveText('This note is not part of the note map.')
})

test('a new note that would take a name from the map needs another name', async () => {
  await launch({ '[old]/Plan.md': '# Plan\n\n[[Ada]]\n', 'Ada.md': '# Ada\n' })
  await tree('Plan').click()
  await page.getByTitle('View mode').click()
  await page.getByRole('menuitemradio', { name: 'Reading' }).click()
  await page.getByRole('button', { name: '⊹ Map' }).click()
  await settled()
  await button('Keep this map').click()
  const name = page.locator('.modal input')
  for (const [taken, reason] of [['Plan', 'would take a name that the map needs'], ['Plan.map', 'would be an outline']]) {
    await name.fill(taken)
    await page.keyboard.press('Enter')
    await expect(page.locator('.modal')).toContainText(reason)
    await expect(name).toHaveValue(taken)
    expect(existsSync(join(vault, `${taken}.md`))).toBe(false)
  }
  await name.fill('Overview')
  await page.keyboard.press('Enter')
  await expect(card()).toContainText('Map of Plan')
  expect(disk('Overview.md')).toBe('# Overview\n\n```map\nnote: [[Plan]]\n```\n')
})

test('a map that would become code in the open note goes into a new one', async () => {
  const code = '# Code\n\n[[Ada]]\n\n```js\nlet a = 1\n'
  await launch({ ...notes, 'Code.md': code })
  await tree('Code').click()
  await page.locator('.note-pane .cm-line', { hasText: 'let a' }).click()
  await page.getByRole('button', { name: '⊹ Map' }).click()
  await settled()
  await button('Keep this map').click()
  await expect(page.locator('.modal')).toContainText('The map cannot go into “Code” at the cursor.')
  await page.locator('.modal input').fill('Overview')
  await page.keyboard.press('Enter')
  await expect(card()).toContainText('Map of Code')
  expect(disk('Code.md')).toBe(code)
})
