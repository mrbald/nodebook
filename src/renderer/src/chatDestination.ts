import type { Settings } from '@shared/types'

const SENT = 'Your questions, the passages that match them and the text you distill'

/** Where text goes with this provider, in plain words for the settings form. */
export function chatDestination({ provider, baseUrl, command }: Settings['talk']['chat']): string {
  if (provider === 'none') return 'Ask and text distillation need one of these. Search works without.'
  if (provider === 'anthropic') return `${SENT} leave this computer and go to Anthropic.`
  if (provider === 'codex-cli' || provider === 'claude-cli') {
    const name = provider === 'codex-cli' ? 'Codex' : 'Claude Code'
    return command
      ? `${SENT} go to the program “${command}”, which Nodebook runs as ${name}. They leave this computer if it sends them on.`
      : `${SENT} leave this computer. ${name} sends them to the account it is signed in to.`
  }
  if (provider === 'cli') return `${SENT} go to your command. They leave this computer if the command sends them on.`
  if (!baseUrl) {
    return provider === 'ollama'
      ? `${SENT} go to Ollama on this computer. They leave it only if you pick one of Ollama’s cloud models.`
      : `${SENT} go to the server at the address you enter.`
  }
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : null
  // `localhost:11434` alone parses too, with `localhost:` as its protocol.
  if (!url || !/^https?:$/.test(url.protocol)) {
    return 'This address does not work. It should look like http://localhost:11434/v1.'
  }
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    ? `${SENT} go to a server on this computer. They leave it if that server sends them on.`
    : `${SENT} leave this computer and go to ${url.host}.`
}
