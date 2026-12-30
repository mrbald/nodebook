import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '@shared/settings'
import type { Settings } from '@shared/types'
import { chatDestination } from './chatDestination'

const where = (provider: Settings['talk']['chat']['provider'], baseUrl = '', command = ''): string =>
  chatDestination({ ...DEFAULTS.talk.chat, provider, baseUrl, command })

describe('chatDestination', () => {
  it('says that hosted providers get the text', () => {
    for (const provider of ['anthropic', 'codex-cli', 'claude-cli'] as const) {
      expect(where(provider)).toContain('leave this computer')
    }
  })

  it('reads the address, not the name of the provider', () => {
    expect(where('ollama')).toContain('go to Ollama on this computer')
    expect(where('ollama', 'https://box.example:9000/v1')).toContain('leave this computer and go to box.example:9000')
    expect(where('openai-compat', 'https://api.openai.com/v1')).toContain('leave this computer and go to api.openai.com')
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      expect(where('openai-compat', `http://${host}:1234/v1`)).toContain('a server on this computer')
    }
    // A name that only starts like the local one is another computer.
    expect(where('ollama', 'http://localhost.example/v1')).toContain('leave this computer and go to localhost.example')
  })

  it('promises nothing about an address or a command it cannot judge', () => {
    expect(where('openai-compat')).toContain('the address you enter')
    for (const address of ['my server', 'localhost:11434', 'file:///x']) {
      expect(where('ollama', address)).toContain('does not work')
    }
    expect(where('cli')).toContain('if the command sends them on')
    for (const provider of ['codex-cli', 'claude-cli'] as const) {
      expect(where(provider, '', '/opt/mine')).toContain('go to the program “/opt/mine”')
      expect(where(provider, '', '/opt/mine')).not.toContain('signed in')
    }
  })
})
