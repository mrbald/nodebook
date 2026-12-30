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
})

test('the form follows the file, and shows the default for a value that means nothing', async () => {
  await launch(MINE)
  await editFile()
  await expect(page.locator('.settings-form')).toHaveCount(0)
  await writeToml('[editor]\nfontSize = "huge"\ndefaultMode = "reading"\nautosaveDelayMs = 1500\n[journal]\nfolder = "Log"\n')

  // Nothing is saved yet: the form starts from the text on screen.
  await backToForm()
  await expect(toml()).toHaveCount(0)
  await expect(control('Font size')).toHaveValue('15')
  await expect(control('Open notes in')).toHaveValue('reading')
  await expect(control('Save when you stop typing').locator('option:checked')).toHaveText('After 1.5 seconds')
  await expect(control('Journal folder')).toHaveValue('Log')
  await expect(control('Follow the system')).toBeChecked()
  expect(saved()).toBe(MINE)

  // One choice saves it all, and the editor then starts from that text.
  await control('Save when you leave a note').uncheck()
  await expect.poll(saved).toContain('[editor]\nautosaveOnSwitch = false\nfontSize = "huge"\n')
  await editFile()
  await expect(toml()).toContainText('autosaveOnSwitch = false')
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
