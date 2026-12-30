import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BookEntry, BookEvidence, BookExportOptions, BookProvenance } from '../../shared/bookExchange'
import { figureMarkdown, figurePath, parseFigurePath, type FigureRef } from '../../shared/figures'
import { parseCitations, parseDocumentNote } from '../../shared/markdown/noteCitations'
import { noteParser } from '../../shared/markdown/noteParser'
import { readField } from '../../shared/properties'
import { harvest } from '../harvest'
import {
  archivedFigureRunIds, archivedVaultRunIds, atomicWrite, contentHash, distillRoot, planRunFiles, readingOutcome,
  readRunJson, readRunMeta, readRunNotes, readRunSource, RESERVED_RUN_IDS, runDir, sourceNoteName
} from './artifact'
import { bookProvenance, type BookBundle } from './bookArchive'
import { cleanBookFigure } from './bookImage'
import { noteName, renderDocumentNote, sourceTitle, type EmittedNote } from './emit'
import { RELATIONS } from './extract'
import { localDirectory, readFigureFile, readLocalFile } from './figureFiles'
import { readingFocus, readStageHistory, storeStages } from './provenance'
import { distillRunId, uniqueRunId } from './runId'

const EXCHANGE = 'exchange.json'
// The archive allows 48 MiB for its manifest. Local metadata also records the
// collision-safe filenames of up to 20,000 members.
const EXCHANGE_RECORD_LIMIT = 64 * 1024 * 1024
interface BookExchangeRecord {
  title: string
  provenance: BookProvenance
  hasSource: boolean
  gallery?: string
  noteFiles?: { id: string; name: string }[]
}

export function readBookExchange(vault: string, id: string): BookExchangeRecord | null {
  try {
    const bytes = readLocalFile(vault, join(runDir(vault, id), EXCHANGE), EXCHANGE_RECORD_LIMIT)
    if (!bytes) return null
    const saved = JSON.parse(bytes.toString('utf8')) as BookExchangeRecord
    if (typeof saved.title !== 'string' || typeof saved.hasSource !== 'boolean') return null
    return {
      title: saved.title, hasSource: saved.hasSource, provenance: bookProvenance(saved.provenance),
      ...(typeof saved.gallery === 'string' ? { gallery: saved.gallery } : {}),
      ...(Array.isArray(saved.noteFiles) ? { noteFiles: saved.noteFiles.filter((entry) =>
        entry && /^n[1-9]\d{0,5}$/.test(entry.id) && typeof entry.name === 'string') } : {})
    }
  } catch {
    return null
  }
}

export function readingProvenance(vault: string, id: string): BookProvenance {
  return collectProvenance(vault, id, readBookExchange(vault, id))
}

function collectProvenance(vault: string, id: string, exchange: BookExchangeRecord | null): BookProvenance {
  if (exchange) return exchange.provenance
  const run = readRunJson(vault, id)
  const windowWeight = run?.readingPlan?.windowWeight
  const focus = readingFocus(run?.focus, run?.generalReading === true)
  return {
    ...(focus ? { focus } : {}),
    ...(run?.sourceKind === 'vault' ? { sourceKind: 'vault' } : {}),
    reading: readingOutcome(run, readRunMeta(vault, id)?.stats),
    stages: readStageHistory(vault, id),
    windowWeight: Number.isSafeInteger(windowWeight) && windowWeight! > 0 ? windowWeight! : null
  }
}

const FRONTMATTER = /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?^---[ \t]*(?:\r?\n|$)(?:\r?\n)?/m
const NOTE_TITLE = /^# [^\r\n]+(?:\r?\n|$)(?:\r?\n)?/
const GENERATED_FIELD = /^([A-Za-z][\w -]*)::[ \t]+\[\[.+\]\]\r?$/
const FIGURE_IMAGE = /!\[((?:\\.|[^\\\]\r\n])*)\]\(((?:\.\/)?figures\/[a-f0-9]{64}\.(?:png|jpg|gif|webp))\)/g
const LINK_END = /^\]\((?:\\.|[^\\()\r\n]|\([^()\r\n]*\))*\)/
const ALLOWED_RELATIONS = new Set<string>([...RELATIONS, 'related_to', 'mentions', 'links_to'])

function metadataLength(text: string): number {
  const header = FRONTMATTER.exec(text)
  return header?.index === 0 ? header[0].length : 0
}

function trimBlankLines(text: string): string {
  return text.replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/g, '')
}

function rewriteWiki(body: string, targets: Map<string, string>): string {
  const pieces: string[] = []
  let from = 0
  noteParser.parse(body).iterate({ enter(node) {
    if (node.name === 'Blockquote') return false
    if (node.name !== 'Wikilink') return
    const target = body.slice(node.from + 2, node.to - 2)
    const marker = target.search(/\\?\||#/)
    const name = (marker < 0 ? target : target.slice(0, marker)).trim()
    const replacement = targets.get(name.toLowerCase())
    const suffix = marker < 0 ? '' : target.slice(marker)
    const alias = target.split('|').at(1)
    pieces.push(body.slice(from, node.from), replacement
      ? `[[${replacement}${suffix}]]`
      : alias ?? (/[\\/:]/.test(name) ? '' : name))
    from = node.to
  } })
  pieces.push(body.slice(from))
  return pieces.join('')
}

interface TextEdit {
  start: number
  end: number
  text: string
}

/** Keep the source offsets usable while removing headers and rewriting image URLs. */
function rewriteImages(text: string, figures: Map<string, string>, header = 0) {
  const edits: TextEdit[] = header ? [{ start: 0, end: header, text: '' }] : []
  for (const match of text.matchAll(FIGURE_IMAGE)) {
    let start = match.index
    let end = start + match[0].length
    if (start < header) continue
    // Converted HTML can link a figure to its original URL. Only the local
    // image and its reviewed caption travel with the book.
    if (start > header && text[start - 1] === '[' && text[end] === ']') {
      const lineEnd = text.indexOf('\n', end)
      const wrapper = LINK_END.exec(text.slice(end, lineEnd < 0 ? undefined : lineEnd))
      if (wrapper) {
        start--
        end += wrapper[0].length
      }
    }
    const oldPath = figurePath(parseFigurePath(match[2])!)
    const newPath = figures.get(oldPath)
    const rewritten = newPath ? `![${match[1]}](${newPath})` : ''
    if (text.slice(start, end) !== rewritten) edits.push({ start, end, text: rewritten })
  }
  const parts: string[] = []
  let from = 0
  for (const edit of edits) {
    parts.push(text.slice(from, edit.start), edit.text)
    from = edit.end
  }
  parts.push(text.slice(from))
  return {
    text: parts.join(''),
    span(start: number, end: number): [number, number] | undefined {
      let offset = 0
      for (const edit of edits) {
        if (edit.start >= end) break
        if (edit.end > start) return undefined
        offset += edit.text.length - (edit.end - edit.start)
      }
      return [start + offset, end + offset]
    }
  }
}

/** Translate only the needed positions, in one pass over the source. */
function positions(text: string, indices: number[], toCodePoints: boolean): Map<number, number> {
  const result = new Map<number, number>()
  const sorted = [...new Set(indices)].sort((a, b) => a - b)
  let point = 0
  let unit = 0
  let next = 0
  while (next < sorted.length) {
    const here = toCodePoints ? unit : point
    const wanted = sorted[next]
    if (here < wanted && unit < text.length) {
      unit += text.codePointAt(unit)! > 0xffff ? 2 : 1
      point++
      continue
    }
    if (here === wanted) result.set(wanted, toCodePoints ? point : unit)
    next++
  }
  return result
}

function nativeBody(content: string): string {
  const body = content.slice(metadataLength(content)).replace(NOTE_TITLE, '')
  const lines = body.split('\n')
  let first = 0
  while (first < lines.length) {
    const field = GENERATED_FIELD.exec(lines[first])
    if (!field || (field[1] !== 'source' && !ALLOWED_RELATIONS.has(field[1]))) break
    first++
  }
  return trimBlankLines(lines.slice(first).join('\n'))
}

/** Keep the typography of archived literal text while reserving local typed
 * fields for the validated graph. Fenced examples are already inert. */
function inertTypedFields(body: string): string {
  const code: [number, number][] = []
  noteParser.parse(body).iterate({ enter(node) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') code.push([node.from, node.to])
  } })
  let from = 0
  return body.split('\n').map((line) => {
    const start = from
    from += line.length + 1
    if (code.some(([a, b]) => start < b && start + line.length > a)) return line
    const field = readField(line)
    return field?.value ? `${line.slice(0, field.at)}\\${line.slice(field.at)}` : line
  }).join('\n')
}

async function exportFigures(vault: string, id: string, refs: FigureRef[]) {
  const figures: FigureRef[] = []
  const paths = new Map<string, string>()
  const images: BookBundle['images'] = {}
  const renamed = new Map<string, Pick<FigureRef, 'id' | 'ext'>>()
  const dir = runDir(vault, id)
  for (const ref of refs) {
    const path = figurePath(ref)
    let clean = renamed.get(path)
    if (!clean) {
      const image = readFigureFile(vault, join(dir, 'notes'), ref) ?? readFigureFile(vault, dir, ref)
      if (!image) throw new Error(`The saved figure “${ref.label}” is unavailable.`)
      const encoded = await cleanBookFigure(image.bytes)
      clean = { id: encoded.id, ext: encoded.ext }
      renamed.set(path, clean)
      paths.set(path, figurePath(clean))
      images[encoded.id] = encoded.bytes
    }
    figures.push({
      ...clean, label: ref.label.replace(/\s+/g, ' ').trim(), location: ref.location.replace(/\s+/g, ' ').trim(),
      ...(ref.caption ? { caption: ref.caption } : {})
    })
  }
  return { figures, paths, images }
}

export async function exportReading(
  vault: string, id: string, options: BookExportOptions
): Promise<BookBundle & { canIncludeFocus: boolean }> {
  const meta = readRunMeta(vault, id)
  if (!meta) throw new Error('Finish the reading before exporting it.')
  const saved = readRunSource(vault, id)
  const exchange = readBookExchange(vault, id)
  if (saved?.exchanged && !exchange) throw new Error('Provenance for the imported notes is unavailable. Reopen the .nbbook file to export the notes again.')
  const staged = readRunNotes(vault, id)
  const sourceNote = staged.find((note) => note.name === sourceNoteName(meta.source) && parseDocumentNote(note.content))
  const sourceText = saved?.text ?? (sourceNote && sourceNote.content.slice(metadataLength(sourceNote.content)))
  const includeSource = options.includeSource && exchange?.hasSource !== false &&
    sourceText !== undefined && sourceNote !== undefined
  if (options.includeSource && !includeSource) throw new Error('This reading has no saved source text to include.')
  const exported = await exportFigures(vault, id, options.includeFigures ? saved?.figures ?? [] : [])
  // Each local vault note's private header was removed before concatenation.
  // A thematic break in the resulting corpus can start an ordinary passage.
  const source = includeSource
    ? rewriteImages(sourceText, exported.paths, saved?.sourceKind === 'vault' ? 0 : metadataLength(sourceText))
    : undefined
  const knowledge = staged.filter((note) => !parseDocumentNote(note.content))
  const localNotes = new Map(knowledge.map((note) => [note.name.normalize('NFC'), note]))
  const previous = exchange?.noteFiles?.flatMap(({ id, name }) => {
    const note = localNotes.get(name.normalize('NFC'))
    return note ? [{ id, note }] : []
  })
  const namedNotes = previous?.length === knowledge.length &&
    new Set(previous.map(({ id }) => id)).size === knowledge.length &&
    new Set(previous.map(({ note }) => note)).size === knowledge.length ? previous :
    knowledge.map((note, i) => ({ note, id: `n${i + 1}` }))
  const notes = namedNotes.map(({ note, id }) => ({
    note, id, entry: harvest(note.name, note.content, { linkedFieldsOnly: true, ignoreQuoteBlocks: true })
  }))
  const ids = new Map(notes.map(({ note, id }) => [note.name.toLowerCase(), id]))
  const localNames = new Map(notes.map(({ note, id }) => [id, note.name]))
  const bodies: Record<string, string> = {}
  const members = new Map<string, string[]>()
  const entries: BookEntry[] = notes.map(({ note, id, entry }) => {
    const links: BookEntry['links'] = []
    const seen = new Set<string>()
    const typed = new Set(entry.triples.filter((t) =>
      t.relation !== 'links_to' && ALLOWED_RELATIONS.has(t.relation)).map((t) => t.object.toLowerCase()))
    for (const { relation, object } of entry.triples) {
      const target = ids.get(object.toLowerCase())
      if (!target || !ALLOWED_RELATIONS.has(relation) || (relation === 'links_to' && typed.has(object.toLowerCase()))) continue
      const key = `${relation}:${target}`
      if (seen.has(key)) continue
      seen.add(key)
      links.push({ relation, target })
      if (relation === 'part_of') {
        const group = members.get(target) ?? []
        group.push(id)
        members.set(target, group)
      }
    }
    bodies[id] = rewriteWiki(rewriteImages(nativeBody(note.content), exported.paths).text, ids)
    const citations: BookEvidence[] = []
    for (const citation of parseCitations(note.content)) {
      const sameSource = !!sourceNote && sourceNote.name.toLowerCase() === citation.source.toLowerCase()
      const excerpt = !citation.quoteOnly && sameSource ? sourceNote.content.slice(citation.start, citation.end) : ''
      const quote = citation.quote ?? excerpt
      if (!quote.trim()) continue
      const evidence: BookEvidence = { quote, ...(citation.where ? { where: citation.where } : {}) }
      if (source && citation.quote === quote && excerpt === quote && sourceNote) {
        // Offsets belong to the staged source note, not the original filename or the detached snapshot header.
        const header = metadataLength(sourceNote.content)
        const span = source.span(citation.start - header, citation.end - header)
        if (citation.start >= header && span && source.text.slice(...span) === quote) evidence.span = span
      }
      citations.push(evidence)
    }
    const kind = entry.kind === 'entity' || entry.kind === 'claim' || entry.kind === 'theme' ? entry.kind : 'concept'
    return { id, title: entry.title, kind, links, members: [], citations }
  })
  for (const entry of entries) {
    if (entry.kind !== 'theme') continue
    entry.members = members.get(entry.id) ?? []
    const memberNames = new Set(entry.members.map((id) => `- ${localNames.get(id)}`))
    const lines = bodies[entry.id].split('\n')
    let first = 0
    while (first < lines.length && memberNames.delete(lines[first])) first++
    bodies[entry.id] = trimBlankLines(lines.slice(first).join('\n'))
  }
  if (source) {
    const citations = entries.flatMap((entry) => entry.citations)
    const mapped = positions(source.text, citations.flatMap((cite) => cite.span ?? []), true)
    for (const cite of citations) {
      if (!cite.span) continue
      const start = mapped.get(cite.span[0]), end = mapped.get(cite.span[1])
      if (start === undefined || end === undefined) delete cite.span
      else cite.span = [start, end]
    }
  }
  const provenance = collectProvenance(vault, id, exchange)
  const focus = provenance.focus
  const canIncludeFocus = focus?.kind === 'custom' && focus.text !== undefined
  if (canIncludeFocus && options.includeFocus !== true) provenance.focus = { kind: 'custom' }
  return {
    canIncludeFocus,
    book: {
      title: options.title ?? exchange?.title ?? sourceTitle(meta.source),
      notes: entries, bodies, figures: exported.figures, provenance,
      ...(source ? { source: source.text } : {})
    },
    images: exported.images
  }
}

/** The display title stays in Markdown. Only the generated basename needs
 * to satisfy both Windows and Unix filesystem rules. */
function localName(title: string): string {
  const clean = noteName(title.normalize('NFC').replace(/\p{Cc}/gu, ' '))
    .replace(/^\.+|[. ]+$/g, '').trim() || 'Untitled'
  const device = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])\s*(?:\.|$)/i
  return device.test(clean) ? noteName(`Note ${clean}`) : clean
}

function allocatedNames(entries: BookEntry[], reserved: string): Map<string, string> {
  const key = (name: string): string => name.normalize('NFC').toLowerCase()
  const taken = new Set([key(reserved)])
  return new Map(entries.map(({ id, title }) => {
    const base = localName(title)
    let name = base
    for (let suffix = 2; taken.has(key(name)); suffix++) name = localName(`${suffix} ${base}`)
    taken.add(key(name))
    return [id, name]
  }))
}

export function importReading(vault: string, { book, images }: BookBundle): string {
  const root = distillRoot(vault)
  const file = `${localName(book.title)}.md`
  const sourceName = sourceNoteName(file)
  const names = allocatedNames(book.notes, sourceName)
  const localGallery = [
    `[nodebook-edition]: #local-${randomUUID()}`,
    '# Source excerpts',
    'The package includes quoted excerpts. Source text was omitted.',
    ...book.figures.flatMap((ref) => [figureMarkdown(ref), ...(ref.caption ? [ref.caption] : [])])
  ].join('\n\n')
  const text = book.source ?? localGallery
  const source = { file, text, hash: contentHash(text), figures: book.figures, sourceKind: book.provenance.sourceKind }
  const citeOffset = renderDocumentNote(source).citeOffset
  const citePositions = positions(source.text, book.notes.flatMap((note) =>
    note.citations.flatMap((cite) => cite.span ?? [])), false)
  const figurePaths = new Map(book.figures.map((ref) => [figurePath(ref), figurePath(ref)]))
  const membership = new Map<string, string[]>()
  for (const theme of book.notes) {
    if (theme.kind !== 'theme') continue
    for (const member of theme.members) {
      const targets = membership.get(member) ?? []
      targets.push(theme.id)
      membership.set(member, targets)
    }
  }
  const emitted: EmittedNote[] = book.notes.map((entry) => {
    const name = names.get(entry.id)!
    const fm = ['---', `kind: ${entry.kind}`]
    if (book.source !== undefined) fm.push(`source: ${sourceName}`)
    if (entry.citations.length) fm.push('cite:')
    for (const [index, evidence] of entry.citations.entries()) {
      const start = evidence.span && citePositions.get(evidence.span[0])
      const end = evidence.span && citePositions.get(evidence.span[1])
      fm.push(`  - chunk: ${index}`)
      if (book.source !== undefined && start !== undefined && end !== undefined && source.text.slice(start, end) === evidence.quote)
        fm.push(`    span: ${start + citeOffset}-${end + citeOffset}`)
      else fm.push('    quote-only: true')
      if (evidence.where) fm.push(`    where: ${JSON.stringify(evidence.where)}`)
      fm.push(`    quote: ${JSON.stringify(evidence.quote)}`)
    }
    fm.push('---')
    const fields = new Set([`source:: [[${sourceName}]]`])
    for (const { relation, target } of entry.links) {
      fields.add(`${relation}:: [[${names.get(target)}]]`)
    }
    for (const theme of membership.get(entry.id) ?? []) fields.add(`part_of:: [[${names.get(theme)}]]`)
    const body = inertTypedFields(
      // A link can turn into plain words here, and those can look like a field.
      rewriteWiki(rewriteImages(book.bodies[entry.id], figurePaths).text, names))
    const members = entry.kind === 'theme' ? entry.members.map((member) => `- ${names.get(member)}`).join('\n') : ''
    const content = [fm.join('\n'), `# ${entry.title}`, [...fields].join('\n'), members, body].filter(Boolean).join('\n\n') + '\n'
    return { name, fileName: `${name}.md`, content }
  })
  const themes = book.notes.filter((entry) => entry.kind === 'theme').map((entry) => names.get(entry.id)!)
  const files = planRunFiles(source, emitted, undefined, themes)
  const exchangeRecord = JSON.stringify({
    title: book.title,
    provenance: { ...book.provenance, stages: storeStages(book.provenance.stages, false) },
    hasSource: book.source !== undefined,
    noteFiles: [...names].map(([id, name]) => ({ id, name })),
    ...(book.source === undefined ? { gallery: sourceName } : {})
  } satisfies BookExchangeRecord)
  if (Buffer.byteLength(exchangeRecord) > EXCHANGE_RECORD_LIMIT) throw new Error('The provenance record exceeds the supported size.')
  if (!localDirectory(vault, root, true)) throw new Error('Staged readings are unavailable.')
  const base = distillRunId(file).replace(/\.{2,}/g, '.')
  const id = uniqueRunId(base, [...readdirSync(root), ...archivedFigureRunIds(vault), ...archivedVaultRunIds(vault), ...RESERVED_RUN_IDS])
  const target = runDir(vault, id)
  const temp = mkdtempSync(join(root, '.incoming-'))
  try {
    mkdirSync(join(temp, 'notes'))
    for (const { relPath, content } of files) atomicWrite(join(temp, relPath), content, true)
    atomicWrite(join(temp, 'source.md'), source.text)
    atomicWrite(join(temp, 'run.json'), JSON.stringify({
      file, hash: source.hash, figures: book.figures, sourceKind: source.sourceKind, createdAt: new Date().toISOString(), exchanged: true
    }))
    atomicWrite(join(temp, EXCHANGE), exchangeRecord)
    for (const ref of book.figures) {
      const path = join(temp, 'notes', figurePath(ref))
      if (lstatSync(path, { throwIfNoEntry: false })) continue
      mkdirSync(dirname(path), { recursive: true })
      atomicWrite(path, Buffer.from(images[ref.id]))
    }
    // The staging root is local. Rename publishes the entire completed run at once.
    if (lstatSync(target, { throwIfNoEntry: false })) throw new Error('A staged reading already uses this name.')
    renameSync(temp, target)
    return id
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
