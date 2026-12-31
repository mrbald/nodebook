import { app, dialog, net, shell, Menu } from 'electron'
import type { BrowserWindow, MenuItemConstructorOptions, MessageBoxOptions, MessageBoxReturnValue } from 'electron'
import type { MenuState } from '../shared/types'
import { APP_COMMANDS, type AppCommand, type AppCommandId } from '../shared/commands'
import { readRecents, clearRecents } from './recents'
import { newerRelease } from './updates'

/** The project home, used by Help ▸ Learn More / About. A hard-coded constant. */
const REPO_URL = 'https://github.com/mrbald/nodebook'

/** Display label for a recent vault: its folder name. */
export function vaultLabel(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path
}

export interface MenuDeps {
  isMac: boolean
  appName: string
  /** Which actions currently apply (greys out the rest). */
  state: MenuState
  /** Recent vault paths, most-recent-first. */
  recents: string[]
  /** Send a command (with optional payload) to the renderer. */
  send: (cmd: string, arg?: string) => void
  /** Open a URL in the system browser. */
  openExternal: (url: string) => void
  /** Show the About box (used on Windows/Linux, which have no app menu). */
  showAbout: () => void
  /** Ask GitHub for a newer version, and say what it answered. */
  checkForUpdates: () => void
  /** Forget recent vaults and rebuild the menu. */
  clearRecents: () => void
}

/**
 * Pure: build the application-menu template. All side effects are injected as
 * callbacks and Electron is only referenced for the `MenuItemConstructorOptions`
 * *type*, so this is unit-testable without an Electron runtime.
 */
export function menuTemplate(d: MenuDeps): MenuItemConstructorOptions[] {
  const { isMac, recents, send, state } = d
  const item = (cmd: AppCommandId, arg?: string): MenuItemConstructorOptions => {
    const command = APP_COMMANDS.find((c: AppCommand) => c.cmd === cmd && c.arg === arg) as AppCommand
    return {
      label: command.label,
      accelerator: command.accelerator,
      enabled: command.enabled?.(state),
      click: () => send(cmd, arg)
    }
  }

  const openRecentSubmenu: MenuItemConstructorOptions[] = recents.length
    ? [
        ...recents.map((p) => ({ label: vaultLabel(p), click: () => send('open-vault', p) })),
        { type: 'separator' as const },
        { label: 'Clear Recently Opened', click: () => d.clearRecents() }
      ]
    : [{ label: 'No Recent Vaults', enabled: false }]

  const preferences = item('settings')
  const updates: MenuItemConstructorOptions = { label: 'Check for Updates…', click: () => d.checkForUpdates() }

  const appMenu: MenuItemConstructorOptions[] = isMac
    ? [
        {
          label: d.appName,
          submenu: [
            { role: 'about' },
            updates,
            { type: 'separator' },
            preferences,
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        }
      ]
    : []

  const fileTail: MenuItemConstructorOptions[] = isMac
    ? [{ role: 'close' }]
    : [preferences, { type: 'separator' }, { role: 'quit' }]

  const helpExtras: MenuItemConstructorOptions[] = isMac
    ? []
    : [updates, { label: 'About Nodebook', click: () => d.showAbout() }]

  return [
    ...appMenu,
    {
      label: 'File',
      submenu: [
        item('new-note'),
        item('new-note-from-selection'),
        item('new-vault'),
        { type: 'separator' },
        item('open-vault-dialog'),
        { label: 'Open Recent', submenu: openRecentSubmenu },
        { type: 'separator' },
        item('find-note'),
        item('search-text'),
        { type: 'separator' },
        item('distill'),
        { type: 'separator' },
        item('save'),
        item('rename-heading'),
        { type: 'separator' },
        item('export-pdf'),
        item('print'),
        { type: 'separator' },
        ...fileTail
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        item('mode-code'),
        item('mode-live'),
        item('mode-reading'),
        item('toggle-read'),
        { type: 'separator' },
        item('map'),
        item('suggest-outline'),
        item('ask'),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        // macOS auto-adds "Enter Full Screen" to the View menu, so only add our
        // own on Windows/Linux — otherwise it shows twice.
        ...((isMac
          ? []
          : [{ type: 'separator' }, { role: 'togglefullscreen' }]) as MenuItemConstructorOptions[])
      ]
    },
    { label: 'Go', submenu: [item('go-back'), item('go-forward'), { type: 'separator' }, item('today'), item('revisit'), item('revisit-this')] },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        item('help'),
        item('help', 'shortcuts'),
        { type: 'separator' },
        ...helpExtras,
        { label: 'Learn More / Report an Issue', click: () => d.openExternal(REPO_URL) },
        { type: 'separator' },
        { role: 'toggleDevTools' }
      ]
    }
  ]
}

let checking = false

/** Only the reader starts this: Nodebook never looks by itself. It cannot replace
 *  its own copy, because the macOS build has no Apple signature. */
async function checkForUpdates(tell: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>): Promise<void> {
  if (checking) return
  checking = true
  try {
    const current = app.getVersion()
    const newer = await newerRelease(current, (url, init) => net.fetch(url, init))
    if (!newer) {
      await tell({ type: 'info', message: 'You have the newest version', detail: `This is Nodebook ${current}.`, buttons: ['OK'] })
      return
    }
    const { response } = await tell({
      type: 'info',
      message: `Nodebook ${newer} is available`,
      detail: `This is Nodebook ${current}. Download the new version and install it over this one. Your notes and settings stay.`,
      buttons: ['Open Download Page', 'Not Now'],
      defaultId: 0,
      cancelId: 1
    })
    if (response === 0) await shell.openExternal(`${REPO_URL}/releases/latest`)
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    await tell({ type: 'warning', message: 'Could not check for updates', detail: why, buttons: ['OK'] })
  } finally {
    checking = false
  }
}

/** Build + install the application menu. Reads the live recents list; pass a
 *  getter for the window so the menu works regardless of build/create order and
 *  across window recreation, plus the current enabled-state. Call again whenever
 *  recents or the state change. */
export function buildAppMenu(getWin: () => BrowserWindow | null, state: MenuState): void {
  const tell = (options: MessageBoxOptions): Promise<MessageBoxReturnValue> => {
    const win = getWin()
    return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)
  }
  const showAbout = (): void => {
    void tell({
      type: 'info',
      title: 'About Nodebook',
      message: 'Nodebook',
      detail: `Version ${app.getVersion()}\nA local-first, source-mode Markdown notebook.\n${REPO_URL}`,
      buttons: ['OK']
    })
  }
  const template = menuTemplate({
    isMac: process.platform === 'darwin',
    appName: app.name,
    state,
    recents: readRecents(),
    send: (cmd, arg) => getWin()?.webContents.send('menu:command', cmd, arg),
    openExternal: (url) => void shell.openExternal(url),
    showAbout,
    checkForUpdates: () => void checkForUpdates(tell),
    clearRecents: () => {
      clearRecents()
      buildAppMenu(getWin, state)
    }
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
