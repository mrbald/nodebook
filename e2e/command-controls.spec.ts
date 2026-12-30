import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import react from '@vitejs/plugin-react'
import { build } from 'vite'

const fixtureUrl = 'https://command-controls.example.test'
const fixtureHtml = `<!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <title>Command controls fixture</title>
      <link rel="stylesheet" href="/fixture.css" />
    </head>
    <body>
      <div id="root"></div>
      <script type="module" src="/fixture.js"></script>
    </body>
  </html>`
const assets = new Map<string, { contentType: string; body: string }>()

test.beforeAll(async () => {
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [react()],
    build: {
      write: false,
      lib: {
        entry: resolve(__dirname, 'fixtures/command-controls/main.tsx'),
        formats: ['es'],
        fileName: () => 'fixture.js',
        cssFileName: 'fixture'
      }
    }
  })
  const output = Array.isArray(bundle) ? bundle[0] : bundle
  if (!output || !('output' in output)) throw new Error('Vite did not build the fixture')
  for (const file of output.output) {
    if (file.type === 'chunk') {
      assets.set('/' + file.fileName, { contentType: 'text/javascript', body: file.code })
    } else if (file.fileName.endsWith('.css')) {
      const body = typeof file.source === 'string' ? file.source : Buffer.from(file.source).toString()
      assets.set('/' + file.fileName, { contentType: 'text/css', body })
    }
  }
  if (!assets.has('/fixture.js') || !assets.has('/fixture.css')) {
    throw new Error('Missing fixture bundle files: ' + [...assets.keys()].join(', '))
  }
  assets.set('/', { contentType: 'text/html', body: fixtureHtml })
})

test.beforeEach(async ({ page }) => {
  await page.route(fixtureUrl + '/**', async (route) => {
    const asset = assets.get(new URL(route.request().url()).pathname)
    if (asset) await route.fulfill(asset)
    else await route.abort()
  })
  await page.goto(fixtureUrl)
})

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([])
})

function respondToFixture(
  page: Page,
  name: 'fixture-complete' | 'fixture-pause-response',
  error: string | null
): Promise<void> {
  return page.evaluate(({ name, error }) => {
    window.dispatchEvent(new CustomEvent(name, { detail: error }))
  }, { name, error })
}

test('the reader can review and cancel a command without running it', async ({ page }) => {
  const start = page.getByRole('button', { name: 'Start fixture command' })
  const dialog = page.getByRole('dialog', { name: 'Review fixture command' })

  await start.click()
  await expect(dialog).toHaveAccessibleDescription('Add one line to the fixture note.')
  await expect(dialog.getByText('Add one line to the fixture note.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(start).toBeFocused()
  await expect(page.getByText('Fixture runs: 0')).toBeVisible()
})

test('keyboard navigation keeps focus in the preview and requires explicit approval', async ({ page }) => {
  const start = page.getByRole('button', { name: 'Start fixture command' })
  const dialog = page.getByRole('dialog', { name: 'Review fixture command' })
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  const approve = dialog.getByRole('button', { name: 'Run fixture command' })

  await start.focus()
  await page.keyboard.press('Enter')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(start).toBeFocused()
  await expect(page.getByText('Fixture runs: 0')).toBeVisible()

  await page.keyboard.press('Enter')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(approve).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(approve).toBeFocused()
  await dialog.getByText('Add one line to the fixture note.').click()
  await page.keyboard.press('Tab')
  await expect(cancel).toBeFocused()
  await dialog.getByText('Add one line to the fixture note.').click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(start).toBeFocused()
  await expect(page.getByText('Fixture runs: 0')).toBeVisible()
})

test('the reader can approve once, see progress, dismiss either outcome, and run again', async ({ page }) => {
  const start = page.getByRole('button', { name: 'Start fixture command' })
  const dialog = page.getByRole('dialog', { name: 'Review fixture command' })
  const approve = dialog.getByRole('button', { name: 'Run fixture command' })
  const progress = page.getByRole('status').filter({ hasText: 'Updating fixture note…' })
  const preparing = page.getByRole('status').filter({ hasText: 'Preparing fixture command…' })

  await start.click()
  await approve.evaluate((button: HTMLButtonElement) => {
    // React can receive both activations before rendering the pending state.
    button.click()
    button.click()
  })
  await expect(dialog).toBeHidden()
  await expect(preparing).toBeVisible()
  await expect(page.getByText('Fixture runs: 1', { exact: true })).toBeVisible()
  await expect(start).toBeDisabled()
  await page.evaluate(() => { window.dispatchEvent(new Event('fixture-progress')) })
  await expect(progress).toBeVisible()
  await expect(preparing).toBeHidden()

  await respondToFixture(page, 'fixture-complete', null)
  await expect(progress).toBeHidden()
  const success = page.getByRole('status').filter({ hasText: 'Fixture note updated.' })
  await expect(success).toBeVisible()
  const dismiss = page.getByRole('button', { name: /dismiss/i })
  await dismiss.click()
  await expect(success).toBeHidden()

  await start.click()
  await approve.focus()
  await page.keyboard.press('Enter')
  await expect(preparing).toBeVisible()
  await expect(page.getByText('Fixture runs: 2', { exact: true })).toBeVisible()
  await respondToFixture(page, 'fixture-complete', 'Fixture update failed.')
  await expect(preparing).toBeHidden()
  const failure = page.getByRole('alert').filter({ hasText: 'Fixture update failed.' })
  await expect(failure).toBeVisible()
  await dismiss.focus()
  await page.keyboard.press('Space')
  await expect(failure).toBeHidden()

  await start.click()
  await expect(dialog).toBeVisible()
})

test('a rejected Pause leaves the command active and an accepted Pause lets the reader run again', async ({ page }) => {
  const start = page.getByRole('button', { name: 'Start fixture command' })
  const approve = page.getByRole('button', { name: 'Run fixture command' })
  const pause = page.getByRole('button', { name: 'Pause', exact: true })
  const progress = page.getByRole('status').filter({ hasText: 'Updating fixture note…' })
  const pausing = page.getByRole('status').filter({ hasText: 'Pausing fixture command…' })

  await start.click()
  await approve.click()
  await expect(pause).toBeHidden()
  await page.evaluate(() => { window.dispatchEvent(new Event('fixture-progress')) })
  await expect(progress).toBeVisible()
  await pause.evaluate((button: HTMLButtonElement) => {
    button.click()
    button.click()
  })
  await expect(pausing).toBeVisible()
  await expect(pause).toBeDisabled()
  await expect(page.getByText('Fixture pause requests: 1', { exact: true })).toBeVisible()

  await respondToFixture(page, 'fixture-pause-response', 'Fixture pause was rejected.')
  const failure = page.getByRole('alert').filter({ hasText: 'Fixture pause was rejected.' })
  await expect(failure).toBeVisible()
  await expect(progress).toBeVisible()
  await expect(start).toBeDisabled()
  await expect(pause).toBeEnabled()
  await failure.getByRole('button', { name: 'Dismiss' }).click()

  await pause.click()
  await expect(page.getByText('Fixture pause requests: 2', { exact: true })).toBeVisible()
  await respondToFixture(page, 'fixture-pause-response', null)
  await expect(pausing).toBeVisible()
  await expect(pause).toBeDisabled()
  await expect(start).toBeDisabled()
  await respondToFixture(page, 'fixture-complete', 'Fixture command paused.')
  await expect(pausing).toBeHidden()
  const paused = page.getByRole('status').filter({ hasText: 'Fixture command paused.' })
  await expect(paused).toBeVisible()
  await paused.getByRole('button', { name: 'Dismiss' }).click()

  await start.click()
  await approve.click()
  await expect(page.getByText('Fixture runs: 2', { exact: true })).toBeVisible()
  await respondToFixture(page, 'fixture-complete', null)
  await expect(page.getByRole('status').filter({ hasText: 'Fixture note updated.' })).toBeVisible()
})
