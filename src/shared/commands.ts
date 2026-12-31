import type { MenuState } from './types'

/** One command the app menu can send to the window. */
export interface AppCommand {
  cmd: string
  arg?: string
  label: string
  accelerator?: string
  /** Left out when the command always applies. */
  enabled?: (state: MenuState) => boolean
}

/**
 * The commands behind both the app menu (`main/menu.ts`) and the ⌘K box.
 * A command added here still needs a place in the menu; `menu.test.ts` checks.
 */
export const APP_COMMANDS = [
  { cmd: 'new-note', label: 'New Note', accelerator: 'CmdOrCtrl+N', enabled: (s) => s.hasVault },
  { cmd: 'new-note-from-selection', label: 'New Note from Selection…', enabled: (s) => s.hasNote },
  { cmd: 'new-vault', label: 'New Vault…' },
  { cmd: 'open-vault-dialog', label: 'Open Vault…', accelerator: 'CmdOrCtrl+O' },
  { cmd: 'find-note', label: 'Find Note…', accelerator: 'CmdOrCtrl+K', enabled: (s) => s.hasVault },
  { cmd: 'search-text', label: 'Search Text…', accelerator: 'Shift+CmdOrCtrl+F', enabled: (s) => s.hasVault },
  // One run at a time: main refuses a second one, so don't offer it.
  { cmd: 'distill', label: 'Distill a Document…', enabled: (s) => s.hasVault && !s.distilling },
  { cmd: 'save', label: 'Save', accelerator: 'CmdOrCtrl+S', enabled: (s) => s.canSave },
  { cmd: 'rename-heading', label: 'Rename Heading…', enabled: (s) => s.hasHeading },
  { cmd: 'export-pdf', label: 'Export PDF…', enabled: (s) => s.hasNote },
  { cmd: 'print', label: 'Print…', accelerator: 'CmdOrCtrl+P', enabled: (s) => s.hasNote },
  { cmd: 'mode-code', label: 'Code', accelerator: 'CmdOrCtrl+1', enabled: (s) => s.hasNote },
  { cmd: 'mode-live', label: 'Live', accelerator: 'CmdOrCtrl+2', enabled: (s) => s.hasNote },
  { cmd: 'mode-reading', label: 'Reading', accelerator: 'CmdOrCtrl+3', enabled: (s) => s.hasNote },
  { cmd: 'toggle-read', label: 'Toggle Reading', accelerator: 'CmdOrCtrl+E', enabled: (s) => s.hasNote },
  { cmd: 'map', label: 'Knowledge Map', accelerator: 'CmdOrCtrl+G', enabled: (s) => s.hasNote },
  { cmd: 'suggest-outline', label: 'Suggest an Outline…', enabled: (s) => s.hasVault },
  { cmd: 'ask', label: 'Ask Your Notes', enabled: (s) => s.canAsk },
  // Not ⌘[ and ⌘]: those indent text in the editor.
  { cmd: 'go-back', label: 'Back', accelerator: 'CmdOrCtrl+Alt+Left', enabled: (s) => s.canGoBack },
  { cmd: 'go-forward', label: 'Forward', accelerator: 'CmdOrCtrl+Alt+Right', enabled: (s) => s.canGoForward },
  // No shortcut: the editor uses ⌘D to select the next match.
  { cmd: 'today', label: 'Today', enabled: (s) => s.hasVault },
  { cmd: 'revisit-this', label: 'Revisit This Note Later', enabled: (s) => s.canMark },
  { cmd: 'revisit', label: 'Revisit Notes', enabled: (s) => s.hasVault },
  { cmd: 'settings', label: 'Preferences…', accelerator: 'CmdOrCtrl+,' },
  { cmd: 'help', label: 'Markdown & Syntax' },
  // Same document, scrolled to its shortcuts section (not a duplicate opener).
  { cmd: 'help', arg: 'shortcuts', label: 'Keyboard Shortcuts' }
] as const satisfies readonly AppCommand[]

export type AppCommandId = (typeof APP_COMMANDS)[number]['cmd']
