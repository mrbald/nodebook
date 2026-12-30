import { app } from 'electron'
import { join } from 'path'
import { existsSync, writeFileSync, readFileSync } from 'fs'
import { DEFAULT_EMBED_MODEL, type Settings } from '../shared/types'
import { DEFAULTS, DEFAULT_TOML, fileApiKey, parseSettings, settingsSyntaxError } from '../shared/settings'
import { environmentKey, type ProviderConfig } from './rag/provider'

export * from '../shared/settings'
export { DEFAULT_EMBED_MODEL }

/**
 * App-level settings, stored as hand-editable TOML at
 * `<userData>/settings.toml`. What the text means is in `shared/settings.ts`;
 * this is the thin fs wrapper around it.
 */

export function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.toml')
}

/** Create the settings file with documented defaults if it does not exist. */
export function ensureSettingsFile(): string {
  const path = settingsPath()
  if (!existsSync(path)) writeFileSync(path, DEFAULT_TOML, 'utf8')
  return path
}

// The last successfully-parsed settings. When the user saves a file with a
// syntax error, the app keeps running on these instead of snapping every
// option back to factory defaults mid-edit (the renderer shows the error).
let lastGood: Settings | null = null

export function readSettings(): Settings {
  ensureSettingsFile()
  try {
    const raw = readFileSync(settingsPath(), 'utf8')
    if (settingsSyntaxError(raw) !== null) return lastGood ?? structuredClone(DEFAULTS)
    lastGood = parseSettings(raw)
    return lastGood
  } catch {
    return lastGood ?? structuredClone(DEFAULTS)
  }
}

/**
 * The chat ProviderConfig for "Ask", including the API key — read from the
 * environment first (ANTHROPIC_API_KEY / OPENAI_API_KEY), then the settings file.
 * One in the file can name its provider in `apiKeyFor`, and then no other gets it.
 * Stays in main: the key is never returned to the renderer. `null` when chat is
 * off (`provider = "none"`).
 */
export function chatProviderConfig(): ProviderConfig | null {
  const s = readSettings()
  if (s.talk.chat.provider === 'none') return null
  let inFile: ReturnType<typeof fileApiKey> = null
  try {
    inFile = fileApiKey(readFileSync(settingsPath(), 'utf8'))
  } catch {
    /* fall through to env-only */
  }
  const tomlKey = inFile && (!inFile.owner || inFile.owner === s.talk.chat.provider) ? inFile.key : ''
  const envKey = environmentKey(s.talk.chat.provider)
  // API keys are only meaningful for HTTP providers — CLI backends authenticate
  // via the CLI's own sign-in (codex login, claude auth login), never a key.
  const isCli =
    s.talk.chat.provider === 'codex-cli' ||
    s.talk.chat.provider === 'claude-cli' ||
    s.talk.chat.provider === 'cli'
  return {
    kind: s.talk.chat.provider,
    model: s.talk.chat.model,
    baseUrl: s.talk.chat.baseUrl || undefined,
    apiKey: isCli ? undefined : envKey || tomlKey || undefined,
    command: s.talk.chat.command || undefined,
    args: s.talk.chat.args.length ? s.talk.chat.args : undefined,
    contextTokens: s.talk.chat.contextTokens || undefined
  }
}
