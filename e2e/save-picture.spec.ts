import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'

const projectRoot = resolve(__dirname, '..')
const MISSING = 'Missing <img src=x onerror=alert(1)> & more'
const vaultNotes: Record<string, string> = {
  Alder: '# Woodland field notes\n\n[[Ash]] and [[Beech]].\n',
  Ash: '# Ash readings\n\n[[Alder]] and [[Beech]].\n',
  Beech: `# Beech measurements\n\n[[Alder]] and [[${MISSING}]].\n`,
  Plane: '# Flight log\n\n[[Engine]] and [[Wing]].\n',
  Engine: '# Engine performance\n\n[[Plane]] and [[Wing]].\n',
  Wing: '# Wing measurements\n\n[[Plane]].\n'
}
const bookNotes: Record<string, string> = {
  'Limits on power': '---\nkind: theme\n---\n# Limits on power\n\nsource:: [[Source book]]\n',
  'A long theme about the rights that every person keeps': '---\nkind: theme\n---\n# A long theme about the rights that every person keeps\n\nsource:: [[Source book]]\n',
  'Courts review laws': '# C\n\nsource:: [[Source book]]\npart_of:: [[Limits on power]]\nsupports:: [[Speech is free]]\n',
  'Vetoes slow laws': '# V\n\nsource:: [[Source book]]\npart_of:: [[Limits on power]]\n',
  'Speech is free': '# S\n\nsource:: [[Source book]]\npart_of:: [[A long theme about the rights that every person keeps]]\n',
  'Trials are public': '# T\n\nsource:: [[Source book]]\npart_of:: [[A long theme about the rights that every person keeps]]\n'
}
const bookThemes = Object.keys(bookNotes).slice(0, 2)

let app: ElectronApplication
let page: Page
let root: string
let vault: string

test.beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'nodebook-save-picture-')))
  vault = join(root, 'vault')
  const run = join(vault, '.distill', 'A small book')
  mkdirSync(join(run, 'notes'), { recursive: true })
  for (const [name, text] of Object.entries(vaultNotes)) writeFileSync(join(vault, `${name}.md`), text)
  for (const [name, text] of Object.entries(bookNotes)) writeFileSync(join(run, 'notes', `${name}.md`), text)
  writeFileSync(join(run, 'notes', 'Source book.md'), '---\nkind: document\n---\n# Source book\n\nText.\n')
  writeFileSync(join(run, 'meta.json'), JSON.stringify({ source: 'book.md', notes: 6 }))
  app = await launchElectron({
    args: [projectRoot],
    env: { ...process.env, NODEBOOK_USER_DATA: join(root, 'user-data'), NODEBOOK_E2E: '1' }
  })
  page = await app.firstWindow()
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vault)
  await page.getByRole('button', { name: 'Open vault' }).click()
})

test.afterAll(async () => {
  await closeElectron(app)
  rmSync(root, { recursive: true, force: true })
})

const saveButton = () => page.getByRole('button', { name: 'Save picture…' })
const canvas = () => page.getByRole('group', { name: 'Knowledge map notes' })

async function openVaultMap(): Promise<void> {
  const close = page.getByRole('button', { name: '✕ Close', exact: true })
  if (await close.count()) await close.click()
  await page.getByRole('button', { name: 'Whole vault map' }).click()
  await expect(canvas()).not.toHaveAttribute('aria-busy', 'true')
}

async function chooseLayout(name: string, layout: string): Promise<void> {
  await page.getByTitle('Map layout').click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(canvas()).toHaveAttribute('data-layout', layout)
  await expect(canvas()).not.toHaveAttribute('aria-busy', 'true')
}

/** What the cards of a routed map say, where a long title is cut short. */
const cardTitles = () => page.locator('.graph-node').evaluateAll((nodes) => nodes.map((node) =>
  [...node.querySelectorAll('text')].map((line) => line.textContent).join(' ')))

/** Answers the next save dialog, and keeps what the app asked it for. */
async function answerDialog(file: string | null): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      Object.assign(globalThis, { asked: args.at(-1) })
      return { canceled: !path, filePath: path ?? '' }
    }) as typeof dialog.showSaveDialog
  }, file)
}

const asked = () => app.evaluate(() => (globalThis as unknown as {
  asked?: { defaultPath: string; filters: { extensions: string[] }[] }
}).asked)

async function save(name: string): Promise<Buffer> {
  const file = join(root, name)
  await answerDialog(file)
  await saveButton().click()
  await expect.poll(() => existsSync(file)).toBe(true)
  return readFileSync(file)
}

const sizeOf = (svg: string): number[] => svg.match(/ width="(\d+)" height="(\d+)" role/)!.slice(1).map(Number)

/** Opens the file with nothing of Nodebook around it, and reports what is there. */
async function openAlone(file: string): Promise<{
  requests: string[]; names: string[]; titles: string[]; outside: string[]; tags: string[]; unsafe: string[]; label: string
}> {
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }) => { void new BrowserWindow({ show: false }).loadURL('about:blank') })
  const alone = await opened
  const requests: string[] = []
  alone.on('request', (request) => requests.push(request.url()))
  await alone.goto(pathToFileURL(file).href)
  const found = await alone.evaluate(() => {
    const svg = document.documentElement as unknown as SVGSVGElement
    const frame = svg.viewBox.baseVal
    const every = [...svg.querySelectorAll('*')]
    const text = (element: Element): string => [...element.children].map((line) => line.textContent).join(' ')
    return {
      names: [...svg.querySelectorAll('g > title')].map((title) => title.textContent ?? '').sort(),
      titles: [...svg.querySelectorAll('g:not([aria-hidden])')].filter((group) => group.firstElementChild?.nodeName === 'text').map(text).sort(),
      outside: every.filter((element) => {
        if (!(element instanceof SVGGraphicsElement)) return false
        const { x, y, width, height } = element.getBBox()
        return x < frame.x || y < frame.y || x + width > frame.x + frame.width || y + height > frame.y + frame.height
      }).map((element) => element.outerHTML),
      tags: [...new Set([svg, ...every].map((element) => element.nodeName))].sort(),
      unsafe: [svg, ...every].flatMap((element) => [...element.attributes])
        .filter(({ name, value }) => /^on|href|^style$/i.test(name) || /url\(|var\(|file:|data:|javascript:/i.test(value))
        .map(({ name, value }) => `${name}=${value}`),
      label: svg.getElementById(svg.getAttribute('aria-labelledby')!).textContent ?? ''
    }
  })
  await alone.close()
  return { requests, ...found }
}

async function checkAlone(name: string, label: string, names: string[], titles = names): Promise<void> {
  const file = join(root, name)
  const alone = await openAlone(file)
  expect(alone.requests).toEqual([pathToFileURL(file).href])
  expect(alone.label).toBe(label)
  expect(alone.names).toEqual([...names].sort())
  expect(alone.titles).toEqual([...titles].sort())
  expect(alone.outside).toEqual([])
  expect(alone.unsafe).toEqual([])
  // No tspan: macOS ignores where one is placed.
  expect(alone.tags.filter((tag) => !['circle', 'desc', 'g', 'path', 'rect', 'svg', 'text', 'title'].includes(tag))).toEqual([])
  expect(readFileSync(file, 'utf8')).not.toContain(root)
}

function checkPng(png: Buffer, svg: string): void {
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(sizeOf(svg).map((side) => side * 2))
}

const everyVaultNote = [...Object.keys(vaultNotes), MISSING]

test('the whole vault map is saved as an SVG or a PNG and stays as it was', async () => {
  await openVaultMap()
  await chooseLayout('Force', 'force')
  const before = await canvas().evaluate((element) => element.outerHTML)

  const svg = (await save('vault.svg')).toString()
  const dialog = (await asked())!
  expect(dialog.defaultPath).toContain('Whole vault map.svg')
  expect(dialog.filters.map(({ extensions }) => extensions)).toEqual([['svg'], ['png']])
  await checkAlone('vault.svg', 'Whole vault map', everyVaultNote)
  checkPng(await save('vault.png'), svg)
  expect(await canvas().evaluate((element) => element.outerHTML)).toBe(before)

  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  expect((await save('zoomed.svg')).toString()).toBe(svg)
})

test('the picture keeps the arrangement, the selected note and what is hidden', async () => {
  await openVaultMap()
  await chooseLayout('Routed (ELK)', 'routed')
  const plain = (await save('routed.svg')).toString()
  expect(plain).not.toContain('opacity="0.95"')
  await checkAlone('routed.svg', 'Whole vault map', everyVaultNote, await cardTitles())

  await page.locator('.graph-node[aria-label="Plane"]').click()
  const selected = (await save('selected.svg')).toString()
  expect(selected.match(/opacity="0.95"/g)).toHaveLength(await page.locator('.graph-edge.is-incident').count())
  expect(sizeOf(selected)).toEqual(sizeOf(plain))

  await page.locator('.graph-node[aria-label="Wing"]').click({ button: 'right' })
  await expect(page.locator('.graph-node[aria-label="Wing"]')).toHaveCount(0)
  await save('hidden.svg')
  await checkAlone('hidden.svg', 'Whole vault map', everyVaultNote.filter((name) => name !== 'Wing'), await cardTitles())
})

test('closing the dialog writes nothing, and a failed save says so', async () => {
  await openVaultMap()
  await answerDialog(null)
  await saveButton().click()
  await expect.poll(asked).toBeTruthy()
  await expect(page.locator('.save-picture')).toHaveText('Save picture…')

  await answerDialog(join(root, 'no such folder', 'map.svg'))
  await saveButton().click()
  await expect(page.locator('.save-picture').getByRole('alert')).toContainText('Could not save the picture.')
  await page.locator('.save-picture').getByRole('button', { name: 'Dismiss' }).click()
})

test('vault themes are saved as they are on the page', async () => {
  await openVaultMap()
  await page.getByRole('button', { name: 'Themes', exact: true }).click()
  const themes = page.getByRole('region', { name: 'Vault themes' })
  const cards = themes.locator('.vault-theme-grid button')
  await expect(cards).toHaveCount(2)
  const svg = (await save('vault-themes.svg')).toString()
  const parts = await cards.evaluateAll((all) => all.flatMap((card) => [...card.children].map((part) => part.textContent!)))
  await checkAlone('vault-themes.svg', 'Vault themes', ['Woodland field notes', 'Flight log'], parts)
  checkPng(await save('vault-themes.png'), svg)
})

test('a book saves its map and its themes', async () => {
  const close = page.getByRole('button', { name: '✕ Close', exact: true })
  if (await close.count()) await close.click()
  await page.locator('.run-item', { hasText: 'A small book' }).press('Enter')
  await expect(canvas()).not.toHaveAttribute('aria-busy', 'true')
  const shown = await page.locator('.graph-node').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')!))
  expect(shown).toHaveLength(7)
  await save('book.svg')
  const { names, label, outside, unsafe } = await openAlone(join(root, 'book.svg'))
  expect(label).toBe('A small book map')
  expect(names).toEqual([...shown].sort())
  expect([...outside, ...unsafe]).toEqual([])

  await page.getByRole('button', { name: 'View: Note map', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Themes', exact: true }).click()
  const overview = page.getByRole('region', { name: 'Overview' })
  await expect(overview.locator('.book-theme')).toHaveCount(2)
  const svg = (await save('book-themes.svg')).toString()
  await checkAlone('book-themes.svg', 'A small book themes', bookThemes, [...bookThemes, '2 notes', '2 notes'])
  checkPng(await save('book-themes.png'), svg)
})

test('a picture is not named after a note that is hidden in it', async () => {
  mkdirSync(join(vault, 'Private'))
  writeFileSync(join(vault, 'Private', 'Secret plan.md'), '# Secret plan\n\n[[Alder]]\n')
  const close = page.getByRole('button', { name: '✕ Close', exact: true })
  if (await close.count()) await close.click()
  await page.locator('.tree-file').filter({ hasText: /^Secret plan$/ }).click()
  await page.locator('.graph-open-btn').click()
  await expect(canvas()).not.toHaveAttribute('aria-busy', 'true')
  expect((await save('shown.svg')).toString()).toContain('Secret plan map')

  await page.getByTitle('Colour the dots by…').click()
  await page.getByRole('menuitemradio', { name: 'Folder', exact: true }).click()
  await page.locator('.graph-legend-item', { hasText: 'Private' }).click()
  await expect(page.locator('.graph-node')).toHaveCount(1)
  expect((await save('neutral.svg')).toString()).not.toContain('Secret')
  expect((await asked())!.defaultPath).toBe('Note map.svg')
})
