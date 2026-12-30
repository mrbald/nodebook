import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { chatProviderConfig, settingsPath } from './settings'

const profile = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => profile.dir } }))

beforeEach(() => {
  profile.dir = mkdtempSync(join(tmpdir(), 'nodebook-key-'))
  vi.stubEnv('OPENAI_API_KEY', 'openai')
  vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(profile.dir, { recursive: true, force: true })
})

it('gives a key from the environment only to the provider it is named for', () => {
  const key = (provider: string, more = ''): string | undefined => {
    writeFileSync(settingsPath(), `[talk.chat]\nprovider = "${provider}"\nbaseUrl = "https://box.example/v1"\n${more}`)
    return chatProviderConfig()?.apiKey
  }
  expect(key('anthropic')).toBe('anthropic')
  expect(key('openai-compat')).toBe('openai')
  for (const provider of ['ollama', 'codex-cli', 'claude-cli', 'cli']) expect(key(provider), provider).toBeUndefined()
  // A key the reader wrote in the file is for the provider in the same file.
  expect(key('ollama', 'apiKey = "mine"\n')).toBe('mine')
})
