import { createHash } from 'node:crypto'
import { basename, isAbsolute, join, normalize, relative } from 'node:path'
import { setImmediate as yieldToLoop } from 'node:timers/promises'
import type { DistillVaultEvidence, MarkdownFile } from '../../shared/types'
import { checkVaultRoot, ignoredInVault, vaultRootIdentity, withinRoot } from '../paths'
export { checkVaultRoot, vaultRootIdentity } from '../paths'
import { chunkMarkdown, type Chunk } from '../rag/chunk'
import type { ProviderConfig } from '../rag/provider'
import { ANTHROPIC_DEFAULT_MODEL, OLLAMA_DEFAULT_URL } from '../rag/chat'
import { readLocalFile } from './figureFiles'
import { orderedVaultPaths } from './vaultReadingOrder'
import type { NoteAlias } from '../../shared/markdown/resolveTarget'
import { findMapBlocks } from '../../shared/noteMap'
import type { GraphRows } from '../graph'

export const VAULT_SNAPSHOT_BYTES = 160 * 1024 * 1024
const FRONTMATTER = /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?^---[ \t]*(?:\r?\n|$)/m
const EXCLUDED_KIND = /^kind:[ \t]*document[ \t]*\r?$/m
const VAULT_OUTPUT = /^vault-distill:[ \t]*true[ \t]*\r?$/m
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

export const VAULT_SNAPSHOT_FILE = 'Vault snapshot.md'
export const VAULT_SNAPSHOT_ARCHIVE = 'vault-snapshots'
export const VAULT_DISTILL_MARKER = 'vault-distill: true'

export interface VaultNoteLocator {
  path: string
  hash: string
  bodyStart: number
  start: number
  end: number
}

export interface VaultReadingInput {
  notes: VaultNoteLocator[]
  chunks: Chunk[]
  chunkHash: string
}

export interface VaultSnapshot {
  id: string
  providerKey: string
  notes: VaultNoteLocator[]
}

function digest(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

export function vaultProviderKey(config: ProviderConfig | null): string {
  if (!config) return ''
  // Authentication can be repaired between attempts without changing the
  // destination or the inference parameters the reader approved.
  const { kind, model, baseUrl, command, args, contextTokens } = config
  return digest(JSON.stringify([kind, model, baseUrl, command, args, contextTokens]))
}

export function vaultProviderDestination(config: ProviderConfig | null): string | null {
  if (!config) return null
  const model = config.model || (config.kind === 'anthropic' ? ANTHROPIC_DEFAULT_MODEL : '')
  const modelLabel = model ? ` · ${model.replace(/[\s]+/g, ' ').slice(0, 120)}` : ''
  const executable = config.command ? basename(config.command) : ''
  if (config.kind === 'anthropic') return `Anthropic${modelLabel}`
  if (config.kind === 'codex-cli') return `Codex CLI (${executable || 'codex'})${modelLabel}`
  if (config.kind === 'claude-cli') return `Claude Code (${executable || 'claude'})${modelLabel}`
  if (config.kind === 'cli') return executable ? `CLI (${executable})` : 'CLI'
  const label = config.kind === 'ollama' ? 'Ollama' : config.kind === 'openai-compat' ? 'OpenAI-compatible server' : config.kind
  const baseUrl = config.baseUrl ?? (config.kind === 'ollama' ? OLLAMA_DEFAULT_URL : undefined)
  if (baseUrl) {
    try {
      const url = new URL(baseUrl)
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        return `${label} (${url.origin}${url.pathname.replace(/\/+$/, '')})${modelLabel}`
      }
    } catch {
      // The provider will report invalid URL settings on start.
    }
  }
  return label + modelLabel
}

/** Use visible Markdown from the ordinary vault scanner, in its listing order.
 * Fail rather than silently use a partial vault when a readable input exceeds
 * the local ceiling or disappears before it can be captured. */
export async function captureVaultNotes(
  root: string, files: MarkdownFile[], signal: AbortSignal, priorOutputs: ReadonlySet<string>,
  triples: GraphRows['triples'], aliases?: readonly NoteAlias[]
): Promise<{ text: string; reading: VaultReadingInput }> {
  const identity = checkVaultRoot(root)
  const captured = new Map<string, { text: string; hash: string; bodyStart: number; chunks: Chunk[] }>()
  let bytes = 0
  const ignored = ignoredInVault(root)
  for (const { path } of files) {
    signal.throwIfAborted()
    if (!withinRoot(root, path) || ignored(path) || /\.map\.md$/i.test(path) || priorOutputs.has(path)) continue
    await yieldToLoop()
    signal.throwIfAborted()
    checkVaultRoot(root, identity)
    // Generated sources use a small header even when their bodies are huge.
    const prefix = readLocalFile(root, path, 4096, true)?.toString('utf8')
    const prefixHeader = prefix && headerOf(prefix)
    if (prefixHeader && excluded(prefixHeader)) continue
    const raw = readLocalFile(root, path, VAULT_SNAPSHOT_BYTES)
    if (!raw) throw new Error('A vault note is unavailable or exceeds the 160 MiB snapshot limit. Refresh the preview and try again.')
    let content: string
    try {
      content = UTF8.decode(raw)
    } catch {
      throw new Error('A vault note is not valid UTF-8.')
    }
    const frontmatter = headerOf(content)
    if (excluded(frontmatter)) continue
    const bodyStart = frontmatter.length
    const body = withoutMaps(content).slice(bodyStart)
    const chunks = chunkMarkdown(body)
    if (chunks.length === 0) continue
    bytes += Buffer.byteLength(body) + 2
    if (bytes > VAULT_SNAPSHOT_BYTES)
      throw new Error('The eligible Markdown notes exceed the 160 MiB vault snapshot limit.')
    captured.set(path, { text: body, hash: digest(content), bodyStart, chunks })
  }
  checkVaultRoot(root, identity)
  if (!captured.size) throw new Error('The vault has no notes with readable Markdown text.')
  const parts: string[] = []
  const notes: VaultNoteLocator[] = []
  const chunks: Chunk[] = []
  let start = 0
  for (const path of orderedVaultPaths([...captured.keys()], triples, aliases)) {
    const { text, hash, bodyStart, chunks: localChunks } = captured.get(path)!
    const end = start + text.length
    for (const chunk of namedChunks(localChunks, notes.length, start)) chunks.push(chunk)
    notes.push({ path: relative(root, path), hash, bodyStart, start, end })
    parts.push(text)
    start = end + 2
  }
  return { text: parts.join('\n\n'), reading: { notes, chunks, chunkHash: vaultChunkHash(chunks) } }
}

/** A map card holds an arrangement and the names of notes hidden in it, and none
 *  of it is on screen. Blanks take its place, so every citation keeps its own. */
const withoutMaps = (content: string): string => findMapBlocks(content).reduceRight((text, { from, to }) =>
  text.slice(0, from) + text.slice(from, to).replace(/[^\r\n]/g, ' ') + text.slice(to), content)

function headerOf(content: string): string {
  const header = FRONTMATTER.exec(content)
  return header?.index === 0 ? header[0] : ''
}

function excluded(header: string): boolean {
  return EXCLUDED_KIND.test(header) || VAULT_OUTPUT.test(header)
}

export function readVaultSnapshot(root: string, raw: unknown, text: string): VaultSnapshot | undefined {
  if (!raw || typeof raw !== 'object') return
  const { id, notes, providerKey } = raw as VaultSnapshot
  if (typeof id !== 'string' || typeof providerKey !== 'string' || !/^[a-f0-9]{64}$/.test(providerKey) ||
      !Array.isArray(notes) || !notes.length) return
  let next = 0
  const ignored = ignoredInVault(root)
  for (const loc of notes) {
    if (!loc || typeof loc.path !== 'string' || !loc.path || loc.path.includes('\0') ||
        isAbsolute(loc.path) || normalize(loc.path) !== loc.path || !/\.md$/i.test(loc.path) ||
        !withinRoot(root, join(root, loc.path)) || ignored(join(root, loc.path)) ||
        typeof loc.hash !== 'string' || !/^[a-f0-9]{64}$/.test(loc.hash) ||
        !Number.isSafeInteger(loc.bodyStart) || loc.bodyStart < 0 ||
        loc.start !== next || !Number.isSafeInteger(loc.end) || loc.end <= loc.start || loc.end > text.length) return
    if (loc.end < text.length && text.slice(loc.end, loc.end + 2) !== '\n\n') return
    next = loc.end + 2
  }
  if (next !== text.length + 2) return
  return { id, notes, providerKey }
}

export function vaultNoteAt(notes: readonly VaultNoteLocator[], start: number, end: number): number {
  let left = 0
  let right = notes.length
  while (left < right) {
    const mid = Math.floor((left + right) / 2)
    if (notes[mid].end <= start) left = mid + 1
    else right = mid
  }
  const note = notes[left]
  return note && start >= note.start && end <= note.end ? left : -1
}

function namedChunks(chunks: Chunk[], id: number, offset: number): Chunk[] {
  return chunks.map((chunk) => ({
    ...chunk,
    heading: `Note ${id + 1}${chunk.heading ? ` > ${chunk.heading.slice(0, 160)}` : ''}`,
    start: offset + chunk.start, end: offset + chunk.end
  }))
}

export function vaultSourceChunks(text: string, notes: readonly VaultNoteLocator[]): Chunk[] {
  return notes.flatMap((note, id) => namedChunks(chunkMarkdown(text.slice(note.start, note.end)), id, note.start))
}

export function vaultChunkHash(chunks: readonly Chunk[]): string {
  const hash = createHash('sha1')
  hash.update('[')
  for (let i = 0; i < chunks.length; i++) {
    if (i) hash.update(',')
    hash.update(JSON.stringify(chunks[i]))
  }
  return hash.update(']').digest('hex')
}

export function resolveVaultEvidence(
  root: string, text: string, notes: VaultNoteLocator[], start: number, end: number, quote: string
): DistillVaultEvidence | null {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
      typeof quote !== 'string' || quote.length !== end - start || text.slice(start, end) !== quote) return null
  const identity = vaultRootIdentity(root)
  if (!identity) return null
  const loc = notes[vaultNoteAt(notes, start, end)]
  if (!loc) return null
  const title = loc.path
  const path = join(root, loc.path)
  const local = withinRoot(root, path) && relative(root, path) === loc.path && !ignoredInVault(root)(path)
    ? readLocalFile(root, path, VAULT_SNAPSHOT_BYTES) : null
  if (local && vaultRootIdentity(root) === identity) {
    try {
      const live = UTF8.decode(local)
      const unchanged = digest(live) === loc.hash
      const header = headerOf(live)
      const position = unchanged ? loc.bodyStart + start - loc.start :
        excluded(header) ? -1 : live.indexOf(quote, header.length)
      // Check for overlaps too. An unchanged note preserves exact occurrence
      // identity, while an edited note must have exactly one matching quote.
      if (position >= 0 && live.slice(position, position + quote.length) === quote &&
          (unchanged || live.indexOf(quote, position + 1) < 0)) {
        return { kind: 'note', path, title, text: live, start: position, end: position + quote.length }
      }
    } catch {
      // The live note can no longer be read as UTF-8.
    }
  }
  return { kind: 'snapshot', title, text: text.slice(loc.start, loc.end), start: start - loc.start, end: end - loc.start }
}
