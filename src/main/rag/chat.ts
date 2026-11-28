import {
  ContextLengthError,
  inputBudgetFor,
  isContextLengthMessage,
  type ChatImage,
  type ChatModel,
  type ChatRequest,
  type ProviderConfig
} from './provider'
import { claudeCliChat, codexCliChat, genericCliChat } from './cliChat'
import { tagError } from '../distill/retry'
import { ASK_SYSTEM } from './ask'

/**
 * Chat adapters for "Ask" — each turns a grounded request into a token stream.
 * Lazily selected from the provider config; nothing here runs unless chat is on.
 * In e2e (`NODEBOOK_E2E`) a deterministic stub stands in for the network so the
 * Ask flow is testable without a key.
 */

/** Parse a Server-Sent-Events response, yielding each `data:` payload line. */
async function* sseData(res: Response, maxBytes?: number): AsyncIterable<string> {
  if (!res.body) return
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (maxBytes !== undefined) {
        bytes += value.length
        if (bytes > maxBytes) throw new Error('Figure analysis exceeded its response limit.')
      }
      buf += dec.decode(value, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line.startsWith('data:')) yield line.slice(5).trim()
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

interface DeltaEvent {
  model?: string
  message?: { model?: string }
  type?: string
  delta?: { type?: string; text?: string }
  choices?: Array<{ delta?: { content?: string } }>
}

/** Attach the image to the latest user turn, preserving ordinary text requests. */
function withImage<T extends { role: string; content: string }>(
  messages: T[],
  image: ChatImage | undefined,
  imageBlock: (mime: string, data: string) => unknown
): (T | { role: string; content: unknown[] })[] {
  if (!image) return messages
  const at = messages.map((message) => message.role).lastIndexOf('user')
  if (at < 0) throw new Error('An image requires a user message.')
  const block = imageBlock(image.mime, Buffer.from(image.bytes).toString('base64'))
  return messages.map((message, i) => i === at
    ? { role: message.role, content: [{ type: 'text', text: message.content }, block] }
    : message)
}

export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-4-6'
const IMAGE_RESPONSE_BYTES = 512 * 1024

function anthropicChat(cfg: ProviderConfig): ChatModel {
  // Empty cfg.model means "provider default" (see ProviderConfig doc).
  const model = cfg.model || ANTHROPIC_DEFAULT_MODEL
  return {
    id: `anthropic:${model}`,
    async *chat(req: ChatRequest): AsyncIterable<string> {
      if (!cfg.apiKey) throw new Error('No API key — set ANTHROPIC_API_KEY or [talk.chat] apiKey.')
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: req.signal,
        ...(req.image || cfg.vaultInput ? { redirect: 'error' } as const : {}),
        headers: {
          'content-type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model,
          // 4096 gives a distill extraction prompt room to finish its JSON
          // instead of being clipped mid-object. TODO: a settings knob per
          // provider/model once there's a concrete need to tune it further.
          max_tokens: req.image ? 1200 : 4096,
          system: req.system,
          messages: withImage(req.messages.filter((m) => m.role !== 'system'), req.image, (media_type, data) => ({
            type: 'image', source: { type: 'base64', media_type, data }
          })),
          stream: true
        })
      })
      // The status travels with the error: a 429 or a 5xx is worth retrying, a
      // 401 never is, and distill's retry policy must not guess from the prose.
      if (!res.ok) {
        if (req.image) {
          await res.body?.cancel()
          throw new Error(`Anthropic API rejected the figure (HTTP ${res.status}).`)
        }
        const body = await res.text()
        // "Too long" is not a fault to retry — it is an instruction to send
        // less, which distill answers by splitting the window.
        if (isContextLengthMessage(body))
          throw new ContextLengthError(`Anthropic API ${res.status}: ${body.slice(0, 200)}`)
        throw tagError(new Error(`Anthropic API ${res.status}: ${body.slice(0, 200)}`), {
          status: res.status
        })
      }
      // No `[DONE]` sentinel on this path — that's an OpenAI-ism (see
      // openaiCompatChat below). Anthropic's stream just ends.
      for await (const data of sseData(res, req.image ? IMAGE_RESPONSE_BYTES : undefined)) {
        try {
          const ev = JSON.parse(data) as DeltaEvent
          if (ev.type === 'message_start' && typeof ev.message?.model === 'string') cfg.onModel?.(ev.message.model)
          if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
            yield ev.delta.text ?? ''
          }
        } catch {
          /* ignore keep-alive / non-JSON lines */
        }
      }
    }
  }
}

/** Any OpenAI-compatible /chat/completions endpoint (OpenAI, Groq, Ollama, …). */
function openaiCompatChat(cfg: ProviderConfig): ChatModel {
  return {
    id: `openai-compat:${cfg.model}`,
    async *chat(req: ChatRequest): AsyncIterable<string> {
      // Unlike anthropic, there is no sane cross-vendor fallback model id — an
      // empty model would silently send "" (or undefined) to the server.
      if (!cfg.model)
        throw new Error('openai-compat needs a model set in [talk.chat] (e.g. llama3.2 for Ollama).')
      const base = (cfg.baseUrl ?? '').replace(/\/+$/, '')
      if (!base) throw new Error('openai-compat needs a baseUrl (e.g. http://localhost:11434/v1).')
      const messages = req.system
        ? [{ role: 'system', content: req.system }, ...req.messages]
        : req.messages
      const imageTokenLimit = cfg.kind === 'ollama' ? { max_tokens: 1200 } : { max_completion_tokens: 1200 }
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        signal: req.signal,
        ...(req.image || cfg.vaultInput ? { redirect: 'error' } as const : {}),
        headers: {
          'content-type': 'application/json',
          ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {})
        },
        body: JSON.stringify({
          model: cfg.model,
          messages: withImage(messages, req.image, (mime, data) => ({
            type: 'image_url', image_url: { url: `data:${mime};base64,${data}` }
          })),
          stream: true,
          ...(req.image ? imageTokenLimit : {})
        })
      })
      if (!res.ok) {
        if (req.image) {
          await res.body?.cancel()
          throw new Error(`Chat API rejected the figure (HTTP ${res.status}).`)
        }
        const body = await res.text()
        // Covers OpenAI's `context_length_exceeded` and Ollama's "input
        // exceeds the context" alike — both arrive on this path.
        if (isContextLengthMessage(body))
          throw new ContextLengthError(`Chat API ${res.status}: ${body.slice(0, 200)}`)
        throw tagError(new Error(`Chat API ${res.status}: ${body.slice(0, 200)}`), {
          status: res.status
        })
      }
      let observedModel: string | undefined
      for await (const data of sseData(res, req.image ? IMAGE_RESPONSE_BYTES : undefined)) {
        if (data === '[DONE]') break
        try {
          const ev = JSON.parse(data) as DeltaEvent
          if (typeof ev.model === 'string' && ev.model !== observedModel) {
            observedModel = ev.model
            cfg.onModel?.(ev.model)
          }
          const delta = ev.choices?.[0]?.delta?.content
          if (typeof delta === 'string') yield delta
        } catch {
          /* ignore */
        }
      }
    }
  }
}

/** One or two stub items per prose line of every chunk shown: five words from
 *  the start of the line, and five from its end when the line is long enough.
 *  Each quote is a verbatim substring of the chunk it cites, so grounding keeps
 *  it, and the title is that quote. SEVERAL items per chunk (not one) is what
 *  gives a stubbed run enough notes to be worth grouping into themes, which is
 *  what the themes e2e needs. Headings are skipped — a heading's words repeat
 *  in the prose under it, and an ambiguous quote is dropped by design. */
function stubItems(prompt: string): unknown[] {
  const items: unknown[] = []
  const marker = /\[chunk (\d+)[^\]]*\]\n/g
  const hits: { chunkId: number; at: number; from: number }[] = []
  let m: RegExpExecArray | null
  while ((m = marker.exec(prompt)))
    hits.push({ chunkId: Number(m[1]), at: m.index, from: marker.lastIndex })
  for (const [i, h] of hits.entries()) {
    const lines = prompt
      .slice(h.from, i + 1 < hits.length ? hits[i + 1].at : prompt.length)
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && l.split(/\s+/).length >= 5)
    for (const line of lines.slice(0, 8)) {
      const words = line.split(/\s+/)
      // Both ends of a long enough line: two items whose quotes are different,
      // non-overlapping spans, so dedup keeps them apart.
      const quotes = [words.slice(0, 5).join(' ')]
      if (words.length >= 10) quotes.push(words.slice(-5).join(' '))
      for (const quote of quotes)
        items.push({
          kind: 'concept',
          title: quote.replace(/[.,;:!?]+$/, ''),
          summary: 'Stubbed.',
          evidence: [{ chunkId: h.chunkId, quote }],
          links: []
        })
    }
  }
  return items
}

/** Name each `[theme N]` group after the first words of its first and last
 *  member — deterministic, in the notes' own language, and (unlike copying one
 *  member's title outright) not a near-duplicate of a note name. */
function stubThemeNames(prompt: string): unknown[] {
  return prompt
    .split(/\[theme \d+\]\n/)
    .slice(1)
    .map((block, index) => {
      const titles = block
        .split('\n')
        .filter((l) => l.startsWith('- '))
        .map((l) => l.slice(2).trim())
      const words = [titles[0], titles[titles.length - 1]]
        .filter(Boolean)
        .map((t) => t.split(/\s+/)[0])
      return { index, name: [...new Set(words)].join(' ') || `theme ${index + 1}` }
    })
}

/** Deterministic, network-free chat for e2e. For "Ask" it echoes a short grounded
 *  answer with an inline passage citation; for a distill extraction prompt
 *  it returns valid JSON quoting the chunks shown, and for the theme-naming
 *  prompt a name per group — so the whole distill vertical is testable without a
 *  key or network.
 *
 *  Only `messages[0]` is read: a repair retry resends the original prompt there
 *  and appends the bad reply after it, and reading the whole transcript back
 *  would let that text bleed into the last chunk's captured span.
 *
 *  `NODEBOOK_E2E_CHAT_DELAY_MS` stalls each reply, so a spec can catch a run
 *  mid-flight (e.g. to click Cancel) instead of racing an instant answer. */
function stubChat(): ChatModel {
  return {
    id: 'stub',
    async *chat(req: ChatRequest): AsyncIterable<string> {
      if (req.image) {
        yield JSON.stringify({ text: 'This is a test analysis of the selected figure.' })
        return
      }
      const delayMs = Number(process.env.NODEBOOK_E2E_CHAT_DELAY_MS ?? 0)
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
      const system = req.system ?? ''
      const prompt = req.messages[0]?.content ?? ''
      if (system.includes('extract structured knowledge')) {
        yield JSON.stringify({ items: stubItems(prompt) })
        return
      }
      if (system.includes('name groups of related notes')) {
        yield JSON.stringify({ themes: stubThemeNames(prompt) })
        return
      }
      if (system !== ASK_SYSTEM) {
        yield 'pong'
        return
      }
      const { question, passages } = JSON.parse(prompt) as {
        question: string
        passages: { id: string }[]
      }
      for (const tok of [
        'Based on your notes, ',
        `the answer to "${question}" `,
        `is here. See [[${passages[0].id}]].`
      ])
        yield tok
    }
  }
}

/** Ollama's default local OpenAI-compatible endpoint. */
export const OLLAMA_DEFAULT_URL = 'http://localhost:11434/v1'

function build(cfg: ProviderConfig): ChatModel {
  // The e2e door (NODEBOOK_E2E) also swaps in the stub, so the ordinary suite
  // is offline. The live suite (`npm run test:e2e:live`) needs the door open
  // and the model real, and says so with a second flag.
  if (process.env.NODEBOOK_E2E && !process.env.NODEBOOK_E2E_LIVE_CHAT) return stubChat()
  if (cfg.kind === 'anthropic') return anthropicChat(cfg)
  if (cfg.kind === 'openai-compat') return openaiCompatChat(cfg)
  // Ollama is openai-compat pointed at the local server by default (no key).
  if (cfg.kind === 'ollama')
    return openaiCompatChat({ ...cfg, baseUrl: cfg.baseUrl ?? OLLAMA_DEFAULT_URL })
  if (cfg.kind === 'codex-cli') return codexCliChat(cfg)
  if (cfg.kind === 'claude-cli') return claudeCliChat(cfg)
  if (cfg.kind === 'cli') return genericCliChat(cfg)
  throw new Error(`Unsupported chat provider: ${cfg.kind}`)
}

/** The chat model for a config, carrying the prompt budget its family (or the
 *  user's `contextTokens`) declares — distill sizes its reading windows from
 *  it, so "how much can I send" is answered by the model side, not guessed at
 *  the call site. */
export function makeChatModel(cfg: ProviderConfig): ChatModel {
  return Object.assign(build(cfg), { inputBudget: inputBudgetFor(cfg) })
}
