import { test, expect, launchElectron, closeElectron } from './electron'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// The settings form changes single values in settings.toml and keeps the rest.
const MINE = `# My settings
[editor]
fontSize = 15   # for my eyes
mystery = "keep me"

[theme]
followSystem = false
name = "dark"

[talk.chat] # nobody yet
provider = 'none'
`

let app: ElectronApplication
let page: Page
let work: string
let vault: string
let file: string

async function launch(settings: string): Promise<void> {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'nodebook-settings-form-')))
  vault = join(work, 'vault')
  mkdirSync(vault)
  mkdirSync(join(work, 'profile'))
  writeFileSync(join(vault, 'Ada.md'), '# Ada\n\nShe wrote the first program.\n')
  file = join(work, 'profile', 'settings.toml')
  writeFileSync(file, settings)
  app = await launchElectron({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, NODEBOOK_E2E: '1', NODEBOOK_USER_DATA: join(work, 'profile') }
  })
  page = await app.firstWindow()
  await page.evaluate(() => { (window as unknown as Record<string, unknown>).__NODEBOOK_FAKE_EMBED__ = true })
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, vault)
  await page.getByRole('button', { name: 'Open vault', exact: true }).click()
  await page.locator('.tree-file').first().click()
  await openSettings()
}

test.afterEach(async () => {
  await closeElectron(app)
  rmSync(work, { recursive: true, force: true })
})

const openSettings = (): Promise<void> => page.getByRole('button', { name: '⚙ Settings' }).click()
const control = (label: string): Locator => page.locator('.settings-form').getByLabel(label, { exact: true })
const toml = (): Locator => page.locator('.settings-body .cm-content')
const editFile = (): Promise<void> => page.getByRole('button', { name: 'Edit the file' }).click()
const backToForm = (): Promise<void> => page.getByRole('button', { name: 'Back to the form' }).click()
const saved = (): string => readFileSync(file, 'utf8')
const cssVar = (name: string): Promise<string> =>
  page.evaluate((name) => document.documentElement.style.getPropertyValue(name), name)

async function writeToml(text: string): Promise<void> {
  await toml().press('ControlOrMeta+a')
  await page.keyboard.insertText(text)
}

test('each choice applies at once and changes only its own value in the file', async () => {
  await launch(MINE)
  await expect(toml()).toHaveCount(0)
  let expected = MINE

  await control('Font size').fill('18')
  await expect.poll(() => cssVar('--editor-font-size')).toBe('18px')
  expected = expected.replace('fontSize = 15   #', 'fontSize = 18   #')
  await expect.poll(saved).toBe(expected)

  // A size that is out of range changes nothing, and the field goes back.
  await control('Font size').fill('400')
  await control('Font size').blur()
  await expect(control('Font size')).toHaveValue('18')
  expect(saved()).toBe(expected)

  await control('Theme').selectOption('Dracula')
  await expect.poll(() => cssVar('--bg')).toBe('#282a36')
  expected = expected.replace('name = "dark"', 'name = "dracula"')
  await expect.poll(saved).toBe(expected)

  await control('Who answers questions').selectOption('Ollama')
  await expect(page.locator('.ask-open-btn')).toBeVisible()
  expected = expected.replace("provider = 'none'", 'provider = "ollama"')
  await expect.poll(saved).toBe(expected)
  await expect(page.getByText('go to Ollama on this computer')).toBeVisible()
  await control('Address').fill('https://box.example/v1')
  await expect(page.getByText('leave this computer and go to box.example')).toBeVisible()
  await control('Address').press('Enter')
  expected = expected.replace('nobody yet\n', 'nobody yet\nbaseUrl = "https://box.example/v1"\n')
  await expect.poll(saved).toBe(expected)

  // The table for the journal is not in the file yet. Today saves and uses it.
  await control('Journal folder').fill('../outside')
  await expect(page.getByText('Today can’t use this folder.')).toBeVisible()
  await control('Journal folder').fill('Diary')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'today'))
  await expect(page.locator('.tree-file.active')).toBeVisible()
  await expect.poll(() => existsSync(join(vault, 'Diary'))).toBe(true)
  expect(saved()).toBe(`${expected}\n[journal]\nfolder = "Diary"\n`)
  // The window does not close while a page is still opening.
  await expect(page.locator('.note-pane .cm-content')).toBeFocused()
})

test('the form follows the file, and shows the default for a value that means nothing', async () => {
  await launch(MINE)
  await editFile()
  await expect(page.locator('.settings-form')).toHaveCount(0)
  await writeToml('[editor]\nfontSize = "huge"\ndefaultMode = "reading"\nautosaveDelayMs = 1500\n[journal]\nfolder = "Log"\n')

  // Leaving the editor saves, as leaving a note does.
  const edited = '[editor]\nfontSize = "huge"\ndefaultMode = "reading"\nautosaveDelayMs = 1500\n[journal]\nfolder = "Log"\n'
  await backToForm()
  await expect(toml()).toHaveCount(0)
  await expect(control('Font size')).toHaveValue('15')
  await expect(control('Open notes in')).toHaveValue('reading')
  await expect(control('Save when you stop typing').locator('option:checked')).toHaveText('After 1.5 seconds')
  await expect(control('Journal folder')).toHaveValue('Log')
  await expect(control('Follow the system')).toBeChecked()
  expect(saved()).toBe(edited)

  // The editor then starts from what the form saved.
  await control('Save when you leave a note').uncheck()
  await expect.poll(saved).toContain('[editor]\nautosaveOnSwitch = false\nfontSize = "huge"\n')
  await editFile()
  await expect(toml()).toContainText('autosaveOnSwitch = false')
})

test('another provider does not get the model, address or command of the one before', async () => {
  const chat = `[talk.chat]\nprovider = "cli" # mine\nmodel = "m"\nbaseUrl = "https://box.example/v1"\ncommand = "/opt/mine"\napiKey = "k"\n`
  await launch(chat)
  const who = control('Who answers questions')
  await who.selectOption('Codex')
  await expect(page.getByText('Codex sends them to the account it is signed in to')).toBeVisible()
  await expect(control('Command')).toHaveValue('')
  const cleared = chat.replace('"m"', '""').replace('"https://box.example/v1"', '""').replace('"/opt/mine"', '""')
  const owned = (raw: string): string => raw.replace('[talk.chat]\n', '[talk.chat]\napiKeyFor = "cli"\n')
  await expect.poll(saved).toBe(owned(cleared).replace('provider = "cli"', 'provider = "codex-cli"'))

  await control('Command').fill('/opt/codex')
  await expect(page.getByText('go to the program “/opt/codex”, which Nodebook runs as Codex')).toBeVisible()
  await who.selectOption('Ollama')
  await expect(control('Address')).toHaveValue('')
  await expect(page.getByText('The settings file has an API key for another place')).toBeVisible()
  await expect.poll(saved).toBe(owned(cleared).replace('provider = "cli"', 'provider = "ollama"'))

  // Nobody keeps the rest, and going back finds what a provider had.
  await who.selectOption('Nobody')
  await who.selectOption('Your own command')
  await expect(control('Command')).toHaveValue('/opt/mine')
  // The key stays where it was.
  await expect.poll(saved).toBe(chat.replace('[talk.chat]\n', '[talk.chat]\napiKeyFor = "cli"\n'))
})

test('closing Settings does not hand one provider the settings or the key of another', async () => {
  const chat = `[talk.chat]\nprovider = "openai-compat"\nmodel = "m"\nbaseUrl = "https://box.example/v1"\napiKey = "k"\n`
  await launch(chat)
  await control('Who answers questions').selectOption('Nobody')
  const owned = '[talk.chat]\napiKeyFor = "https://box.example/v1"\n'
  await expect.poll(saved).toBe(chat.replace('openai-compat', 'none').replace('[talk.chat]\n', owned))
  await page.locator('.tree-file').first().click()
  await expect(page.locator('.settings-form')).toHaveCount(0)
  await openSettings()
  await control('Who answers questions').selectOption('Ollama')
  await expect(control('Address')).toHaveValue('')
  await expect(page.getByText('an API key for another place, so Nodebook does not send it here')).toBeVisible()
  await expect.poll(saved).toBe(chat.replace('"https://box.example/v1"', '""').replace('[talk.chat]\n', owned)
    .replace('"openai-compat"\nmodel = "m"', '"ollama"\nmodel = ""'))

  // Neither does another address, until the reader says so in the file.
  await control('Address').fill('https://new.example/v1')
  await expect(page.getByText('apiKeyFor = "https://new.example/v1"')).toBeVisible()
  await control('Address').fill('https://box.example/v1')
  await expect(page.getByText('Nodebook can send it to this provider')).toBeVisible()
})

test('search by meaning says why its model could not be loaded', async () => {
  const raw = '[talk]\nenabled = false\n'
  await launch(raw)
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('settings:read')
    ipcMain.handle('settings:read', () => { throw new Error('no network') })
  })
  await page.locator('.talk-cta').click()
  await page.getByRole('button', { name: 'Enable', exact: true }).click()
  await expect(page.locator('.talk-status[role="alert"]')).toContainText('could not be loaded. Check your internet connection')
  await expect(page.locator('.talk-cta')).toBeVisible()
  expect(saved()).toBe(raw)
})

test('a failed switch of search by meaning says why and changes nothing', async () => {
  const raw = 'talk.enabled = false\ntheme.followSystem = false\n'
  await launch(raw)
  await page.locator('.talk-cta').click()
  await page.getByRole('button', { name: 'Enable', exact: true }).click()
  await expect(page.locator('.talk-status[role="alert"]')).toContainText('Settings → Edit the file')
  expect(saved()).toBe(raw)
})

test('passing through the form saves nothing, and leaving the editor asks about an edit', async () => {
  const asks = MINE.replace('mystery', 'autosaveOnSwitch = false\nmystery')
  await launch(asks)
  await editFile()
  await writeToml(asks.replace("'none'", '"ollama"'))
  await backToForm()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Save your changes to “Settings”?')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(toml()).toContainText('ollama')
  await backToForm()
  await dialog.getByRole('button', { name: 'Discard' }).click()

  await expect(control('Who answers questions')).toHaveValue('none')
  await control('Journal folder').focus()
  await control('Font size').focus()
  await control('Font size').blur()
  await control('Save when you leave a note').check()
  await expect.poll(saved).toBe(asks.replace('autosaveOnSwitch = false', 'autosaveOnSwitch = true'))
})

test('Turn off keeps search by meaning when the file has to be changed by hand', async () => {
  const raw = 'talk.enabled = true\ntheme.followSystem = false\n'
  await launch(raw)
  await expect(page.locator('.talk-status .talk-on')).toBeVisible()
  await page.getByRole('button', { name: 'Turn off' }).click()
  await expect(page.locator('.talk-status').getByRole('alert')).toContainText('Settings → Edit the file')
  await expect(page.locator('.talk-status .talk-on')).toBeVisible()
  const status = await page.evaluate(() => window.nodebook.talkStatus())
  expect([status.enabled, status.ready, status.total > 0]).toEqual([true, true, true])
  expect(saved()).toBe(raw)
})

test('a value the form cannot change stays as it is, and the form says so', async () => {
  const raw = 'editor = { fontSize = 20 }\n'
  await launch(raw)
  await expect(control('Font size')).toHaveValue('20')
  await control('Font size').fill('21')
  await expect(page.getByRole('alert')).toHaveText('Change this one in the file.')
  await control('Font size').blur()
  await expect(control('Font size')).toHaveValue('20')
  expect(saved()).toBe(raw)
})

test('a file with an error opens in the editor, and the form waits until it is fixed', async () => {
  await launch('[editor\nfontSize = 20\n')
  await expect(toml()).toBeVisible()
  await expect(page.locator('.settings-error')).toContainText('the file has a TOML error')
  await backToForm()
  await expect(toml()).toBeVisible()
  await expect(page.locator('.settings-error')).toContainText('Fix this TOML error to go back to the form.')
  await writeToml('[editor]\nfontSize = 20\n')
  await backToForm()
  await expect(page.locator('.settings-error')).toHaveCount(0)
  await expect(control('Font size')).toHaveValue('20')

  await page.getByRole('button', { name: 'Reset to defaults' }).click()
  await page.locator('.modal-btn-danger').click()
  await expect(control('Font size')).toHaveValue('15')
  await expect.poll(saved).toContain('# Nodebook settings')
})

test('search by meaning starts and stops from the form, and the form follows the sidebar', async () => {
  await launch(MINE)
  await control('Search by meaning').check()
  await expect(page.locator('.talk-status .talk-on')).toBeVisible()
  await expect.poll(saved).toBe(`${MINE}\n[talk]\nenabled = true\n`)
  await page.getByRole('button', { name: 'Turn off' }).click()
  await expect(control('Search by meaning')).not.toBeChecked()
  expect(saved()).toBe(`${MINE}\n[talk]\nenabled = false\n`)

  await control('Search by meaning').check()
  await expect(page.locator('.talk-status .talk-on')).toBeVisible()
  await control('Search by meaning').uncheck()
  await expect(page.locator('.talk-cta')).toBeVisible()
})

test('long names fit in a small window', async () => {
  const long = 'a-very-long-model-name-'.repeat(8)
  await launch(`${MINE}model = "${long}"\nbaseUrl = "https://${'long.'.repeat(30)}example/v1"\n`)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 600))
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(800)
  for (const name of ['Ollama', 'OpenAI-compatible server', 'Claude Code', 'Your own command']) {
    await control('Who answers questions').selectOption(name)
    const wide = await page.locator('.settings-pane').evaluate((pane) => {
      const { right } = pane.getBoundingClientRect()
      return [pane, ...pane.querySelectorAll('*')]
        .filter((el) => !el.closest('option, optgroup') && el.getBoundingClientRect().right > right + 0.5)
        .map((el) => el.className || el.tagName)
    })
    expect(wide).toEqual([])
  }
  await expect(page.locator('.settings-close')).toBeInViewport({ ratio: 1 })
})
