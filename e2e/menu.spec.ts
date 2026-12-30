import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Page } from '@playwright/test'
import { cpSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve, sep } from 'path'

// Application-menu commands. Playwright can't click the native menu bar, so we
// drive the renderer-facing `menu:command` channel directly (as editor.spec does
// for export-pdf/help) and assert the effects. The menu *structure* is covered
// by the pure menu.test.ts unit test.
const projectRoot = resolve(__dirname, '..')
const fixtureVault = join(__dirname, 'fixtures', 'vault')

let app: ElectronApplication
let page: Page
let vaultA: string
let vaultB: string
let userDataDir: string

async function menuCmd(cmd: string, arg?: string): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, { cmd, arg }) => {
      BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd, arg)
    },
    { cmd, arg }
  )
}

test.beforeAll(async () => {
  test.setTimeout(45_000)
  vaultA = mkdtempSync(join(tmpdir(), 'nodebook-menuA-'))
  cpSync(fixtureVault, vaultA, { recursive: true, filter: (s) => !s.split(sep).includes('.nodebook') })
  vaultB = mkdtempSync(join(tmpdir(), 'nodebook-menuB-'))
  writeFileSync(join(vaultB, 'BetaNote.md'), '# BetaNote\n\nonly in vault B\n')
  userDataDir = mkdtempSync(join(tmpdir(), 'nodebook-menu-ud-'))

  app = await launchElectron({
    args: [projectRoot],
    env: { ...process.env, NODEBOOK_USER_DATA: userDataDir, NODEBOOK_E2E: '1' }
  })
  await app.evaluate(async ({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vaultA)
  page = await app.firstWindow()
  await page.waitForSelector('.open-btn')
  await page.getByRole('button', { name: 'Open vault' }).click()
  await page.waitForSelector('.tree-file')
})

test.afterAll(async () => {
  await closeElectron(app)
})

test('opening a vault records it in recents.json (powers Open Recent)', () => {
  const recents = JSON.parse(readFileSync(join(userDataDir, 'recents.json'), 'utf8'))
  expect(recents).toContain(realpathSync(vaultA))
})

test('menu command: Preferences/settings opens the Settings pane', async () => {
  await menuCmd('settings')
  await expect(page.locator('.settings-title')).toHaveText('Settings')
  // return to the editor for later tests
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
})

test('menu command: Knowledge Map opens the map', async () => {
  await page.locator('.tree-file', { hasText: 'welcome' }).click()
  await menuCmd('map')
  await expect(page.locator('.graph-view')).toBeVisible()
  await page.locator('.graph-close').click()
  await expect(page.locator('.graph-view')).toHaveCount(0)
})

test('menu command: open-vault switches to another vault by path', async () => {
  await menuCmd('open-vault', realpathSync(vaultB))
  await expect(page.locator('.tree-file', { hasText: 'BetaNote' })).toBeVisible()
  // vault B is now the most-recent entry
  const recents = JSON.parse(readFileSync(join(userDataDir, 'recents.json'), 'utf8'))
  expect(recents[0]).toBe(realpathSync(vaultB))
})

test('menu command: new-note prompts and creates a note', async () => {
  await menuCmd('new-note')
  await page.locator('.modal-input').fill('Menu Made Note')
  await page.locator('.modal-btn-primary').click()
  await expect(page.locator('.tree-file', { hasText: 'Menu Made Note' })).toBeVisible()
})

test('menu command: Ask falls back to Settings when no chat provider is configured', async () => {
  await menuCmd('ask') // no [talk.chat] provider in this run → guide the user to Settings
  await expect(page.locator('.settings-title')).toHaveText('Settings')
})

test('with no chat provider, the sidebar shows an Ask setup CTA that opens Settings', async () => {
  await page.locator('.tree-file').first().click() // leave the settings pane
  const cta = page.locator('.ask-cta', { hasText: 'Ask your notes' })
  await expect(cta).toBeVisible()
  await cta.click()
  await expect(page.locator('.settings-title')).toHaveText('Settings')
  await page.locator('.tree-file').first().click()
})

test('menu command: search-text focuses the sidebar search box (⇧⌘F)', async () => {
  await page.locator('.tree-file').first().click() // focus lives in the editor
  await menuCmd('search-text')
  await expect(page.locator('.search-box')).toBeFocused()
})

test('menu command: help with the shortcuts arg opens Help scrolled to the shortcuts table', async () => {
  await menuCmd('help', 'shortcuts')
  await expect(page.locator('.settings-title')).toHaveText(/Help/)
  // The Keyboard-shortcuts heading is scrolled into view (the doc top is not).
  await expect(page.locator('.cm-content h1, .cm-content .cm-line', { hasText: 'Keyboard shortcuts' }).first())
    .toBeInViewport()
  await page.locator('.settings-reset', { hasText: 'Close' }).click()
})

// Reads the real (native) menu item's enabled flag from the main process.
function menuItemEnabled(menuLabel: string, itemLabel: string): Promise<boolean | undefined> {
  return app.evaluate(({ Menu }, { menuLabel, itemLabel }) => {
    const top = Menu.getApplicationMenu()?.items.find((i) => i.label === menuLabel)
    return top?.submenu?.items.find((i) => i.label === itemLabel)?.enabled
  }, { menuLabel, itemLabel })
}

test('the live menu enables note actions once a note is open (states wiring)', async () => {
  await page.locator('.tree-file').first().click()
  await expect.poll(() => menuItemEnabled('File', 'Export PDF…')).toBe(true)
  await expect.poll(() => menuItemEnabled('File', 'Save')).toBe(true)
  await expect.poll(() => menuItemEnabled('View', 'Knowledge Map')).toBe(true)
})

test('Check for Updates says what GitHub answered, and opens only the download page', async () => {
  const check = (answer: { tag?: string; status?: number }) => app.evaluate(async ({ dialog, Menu, net, shell }, { tag, status }) => {
    const said: string[] = []
    net.fetch = async () => new Response(JSON.stringify({ tag_name: tag, html_url: 'https://elsewhere.example' }), { status })
    shell.openExternal = async (url) => { said.push(url) }
    const shown = new Promise<void>((done) => {
      dialog.showMessageBox = (async (...args: unknown[]) => {
        said.push((args.at(-1) as { message: string }).message)
        setTimeout(done, 50)
        return { response: 0, checkboxChecked: false }
      }) as typeof dialog.showMessageBox
    })
    Menu.getApplicationMenu()!.items.flatMap((top) => top.submenu?.items ?? [])
      .find(({ label }) => label === 'Check for Updates…')!.click()
    await shown
    return said
  }, answer)
  expect(await check({ tag: 'v99.0.0' }))
    .toEqual(['Nodebook 99.0.0 is available', 'https://github.com/mrbald/nodebook/releases/latest'])
  expect(await check({ tag: 'v0.0.1' })).toEqual(['You have the newest version'])
  expect(await check({ status: 500 })).toEqual(['Could not check for updates'])
})
