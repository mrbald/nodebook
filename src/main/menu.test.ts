import { describe, it, expect, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { menuTemplate, vaultLabel, type MenuDeps } from './menu'
import { APP_COMMANDS } from '../shared/commands'

const ALL_ON = { hasVault: true, hasNote: true, canMark: true, canSave: true, canAsk: true, distilling: false, canGoBack: true, canGoForward: true, hasHeading: true }

const deps = (over: Partial<MenuDeps> = {}): MenuDeps => ({
  isMac: true,
  appName: 'Nodebook',
  state: ALL_ON,
  recents: [],
  send: () => {},
  openExternal: () => {},
  showAbout: () => {},
  checkForUpdates: () => {},
  clearRecents: () => {},
  ...over
})

const sub = (items: MenuItemConstructorOptions[], label: string): MenuItemConstructorOptions[] =>
  (items.find((m) => m.label === label || m.role === label)?.submenu as MenuItemConstructorOptions[]) ?? []
const item = (items: MenuItemConstructorOptions[], label: string): MenuItemConstructorOptions | undefined =>
  items.find((m) => m.label === label)
const labels = (items: MenuItemConstructorOptions[]): string[] =>
  items.filter((m) => m.label).map((m) => m.label as string)
const roles = (items: MenuItemConstructorOptions[]): string[] =>
  items.filter((m) => m.role).map((m) => String(m.role))

describe('menuTemplate', () => {
  it('File has the core verbs with their shortcuts', () => {
    const file = sub(menuTemplate(deps()), 'File')
    expect(labels(file)).toEqual(
      expect.arrayContaining([
        'New Note',
        'New Vault…',
        'Open Vault…',
        'Open Recent',
        'Find Note…',
        'Search Text…',
        'Save',
        'Export PDF…',
        'Print…'
      ])
    )
    expect(item(file, 'New Note')?.accelerator).toBe('CmdOrCtrl+N')
    expect(item(file, 'Open Vault…')?.accelerator).toBe('CmdOrCtrl+O')
    expect(item(file, 'Find Note…')?.accelerator).toBe('CmdOrCtrl+K')
    expect(item(file, 'Search Text…')?.accelerator).toBe('Shift+CmdOrCtrl+F')
    expect(item(file, 'Save')?.accelerator).toBe('CmdOrCtrl+S')
  })

  it('Go has Back and Forward, each off at its end of the history', () => {
    const go = sub(menuTemplate(deps({ state: { ...ALL_ON, canGoForward: false } })), 'Go')
    expect(item(go, 'Back')).toMatchObject({ accelerator: 'CmdOrCtrl+Alt+Left', enabled: true })
    expect(item(go, 'Forward')).toMatchObject({ accelerator: 'CmdOrCtrl+Alt+Right', enabled: false })
  })

  it('Go has Today and Revisit Notes, both off without a vault', () => {
    const on = sub(menuTemplate(deps()), 'Go')
    const off = sub(menuTemplate(deps({ state: { ...ALL_ON, hasVault: false } })), 'Go')
    for (const label of ['Today', 'Revisit Notes']) {
      expect(item(on, label)?.enabled).toBe(true)
      expect(item(off, label)?.enabled).toBe(false)
    }
    // ⌘D selects the next match in the editor.
    expect(item(on, 'Today')?.accelerator).toBeUndefined()
  })

  it('Go has Revisit This Note Later, off when no note can take the mark', () => {
    const enabled = (canMark: boolean) =>
      item(sub(menuTemplate(deps({ state: { ...ALL_ON, canMark } })), 'Go'), 'Revisit This Note Later')?.enabled
    expect([enabled(true), enabled(false)]).toEqual([true, false])
  })

  it('places every shared command once', () => {
    const calls: string[] = []
    const click = (items: MenuItemConstructorOptions[]): void => items.forEach((entry) => {
      if (Array.isArray(entry.submenu)) click(entry.submenu)
      else (entry.click as (() => void) | undefined)?.()
    })
    click(menuTemplate(deps({ send: (cmd, arg) => calls.push(`${cmd} ${arg ?? ''}`) })))
    expect(calls.sort()).toEqual(APP_COMMANDS.map((c) => `${c.cmd} ${'arg' in c ? c.arg : ''}`).sort())
  })

  it('Open Recent lists vaults (by folder name) + Clear, and is disabled when empty', () => {
    const empty = sub(sub(menuTemplate(deps()), 'File'), 'Open Recent')
    expect(empty).toHaveLength(1)
    expect(empty[0]).toMatchObject({ label: 'No Recent Vaults', enabled: false })

    const calls: Array<[string, string?]> = []
    const tpl = menuTemplate(deps({ recents: ['/home/me/notes', '/tmp/scratch'], send: (c, a) => calls.push([c, a]) }))
    const recent = sub(sub(tpl, 'File'), 'Open Recent')
    expect(labels(recent)).toEqual(['notes', 'scratch', 'Clear Recently Opened'])
    ;(recent[0].click as () => void)()
    expect(calls).toEqual([['open-vault', '/home/me/notes']])
  })

  it('View drops Reload and adds Knowledge Map (⌘G) + Ask', () => {
    const view = sub(menuTemplate(deps()), 'View')
    expect(roles(view)).not.toContain('reload')
    expect(labels(view)).toEqual(expect.arrayContaining(['Knowledge Map', 'Ask Your Notes']))
    expect(item(view, 'Knowledge Map')?.accelerator).toBe('CmdOrCtrl+G')
  })

  it('no duplicate full-screen: macOS lets the system add it; other OSes add our own', () => {
    expect(roles(sub(menuTemplate(deps({ isMac: true })), 'View'))).not.toContain('togglefullscreen')
    expect(roles(sub(menuTemplate(deps({ isMac: false })), 'View'))).toContain('togglefullscreen')
  })

  it('Help has Keyboard Shortcuts, Learn More, and DevTools moved here', () => {
    const help = sub(menuTemplate(deps()), 'help')
    expect(labels(help)).toEqual(
      expect.arrayContaining(['Markdown & Syntax', 'Keyboard Shortcuts', 'Learn More / Report an Issue'])
    )
    expect(roles(help)).toContain('toggleDevTools')
  })

  it('Check for Updates… is once in the menu, where each system has it', () => {
    const checkForUpdates = vi.fn()
    for (const [isMac, menu] of [[true, 'Nodebook'], [false, 'help']] as const) {
      const all = menuTemplate(deps({ isMac, checkForUpdates }))
      expect(all.filter((top) => labels(sub(all, top.label ?? top.role!)).includes('Check for Updates…'))).toHaveLength(1)
      ;(item(sub(all, menu), 'Check for Updates…')?.click as () => void)()
    }
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('Keyboard Shortcuts opens help scrolled to the shortcuts section (not a duplicate)', () => {
    const calls: Array<[string, string?]> = []
    const help = sub(menuTemplate(deps({ send: (c, a) => calls.push([c, a]) })), 'help')
    ;(item(help, 'Markdown & Syntax')?.click as () => void)()
    ;(item(help, 'Keyboard Shortcuts')?.click as () => void)()
    expect(calls).toEqual([
      ['help', undefined],
      ['help', 'shortcuts']
    ])
  })

  it('Find Note… is gated on having a vault', () => {
    const off = sub(menuTemplate(deps({ state: { ...ALL_ON, hasVault: false } })), 'File')
    expect(item(off, 'Find Note…')?.enabled).toBe(false)
  })

  it('Distill a Document… is off while a run is in flight (one at a time)', () => {
    const on = sub(menuTemplate(deps()), 'File')
    expect(item(on, 'Distill a Document…')?.enabled).toBe(true)
    const busy = sub(menuTemplate(deps({ state: { ...ALL_ON, distilling: true } })), 'File')
    expect(item(busy, 'Distill a Document…')?.enabled).toBe(false)
  })

  it('macOS puts Preferences (⌘,) in the app menu; About lives there too', () => {
    const tpl = menuTemplate(deps({ isMac: true }))
    const appMenu = sub(tpl, 'Nodebook')
    expect(item(appMenu, 'Preferences…')?.accelerator).toBe('CmdOrCtrl+,')
    expect(roles(appMenu)).toContain('about')
    // No separate About in Help on macOS (the app menu owns it).
    expect(labels(sub(tpl, 'help'))).not.toContain('About Nodebook')
  })

  it('non-macOS has no app menu; Preferences moves to File and About to Help', () => {
    const tpl = menuTemplate(deps({ isMac: false }))
    expect(tpl[0].label).toBe('File') // no leading app menu
    expect(labels(sub(tpl, 'File'))).toContain('Preferences…')
    expect(labels(sub(tpl, 'help'))).toContain('About Nodebook')
  })

  it('greys out actions that do not apply (states hygiene)', () => {
    const tpl = menuTemplate(deps({ state: {
      hasVault: false, hasNote: false, canMark: false, canSave: false, canAsk: false, distilling: false, canGoBack: false, canGoForward: false,
      hasHeading: false
    } }))
    const file = sub(tpl, 'File')
    const view = sub(tpl, 'View')
    expect(item(file, 'New Note')?.enabled).toBe(false) // no vault
    expect(item(file, 'Save')?.enabled).toBe(false) // nothing savable
    expect(item(file, 'Export PDF…')?.enabled).toBe(false) // no note
    expect(item(file, 'Print…')?.enabled).toBe(false)
    expect(item(view, 'Knowledge Map')?.enabled).toBe(false)
    expect(item(view, 'Ask Your Notes')?.enabled).toBe(false)
    // Always-available actions are not gated.
    expect(item(file, 'Open Vault…')?.enabled).toBeUndefined()
    expect(item(file, 'New Vault…')?.enabled).toBeUndefined()
  })

  it('enables note/vault actions when their preconditions hold', () => {
    const file = sub(menuTemplate(deps({ state: ALL_ON })), 'File')
    expect(item(file, 'New Note')?.enabled).toBe(true)
    expect(item(file, 'Save')?.enabled).toBe(true)
    expect(item(file, 'Export PDF…')?.enabled).toBe(true)
  })
})

describe('vaultLabel', () => {
  it('shows the vault folder name', () => {
    expect(vaultLabel('/home/me/my-notes')).toBe('my-notes')
    expect(vaultLabel('C:\\Users\\me\\notes')).toBe('notes')
    expect(vaultLabel('/trailing/slash/')).toBe('slash')
  })
})
