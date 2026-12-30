import { createHash } from 'node:crypto'
import { zipSync, unzipSync, strToU8 } from 'fflate'
import type { BookEntry, BookEvidence, BookProvenance, PortableBook } from '../../shared/bookExchange'
import { readPdfExtraction } from '../../shared/pdfExtraction'
import { figurePath, type FigureRef } from '../../shared/figures'
import { matchesFigure } from './figureFiles'
import { completeFigureImage, figureImageDimensions } from './figureImage'
import { pixelChunks } from './bookImage'
import { publicFocus, publicStageHistory, storeStages } from './provenance'
import { RELATIONS } from './extract'

const FORMAT = 'nodebook.distilled-book'
export const BOOK_ARCHIVE_LIMIT = 128 * 1024 * 1024
const EXPANDED_LIMIT = 192 * 1024 * 1024
const MEMBER_LIMIT = 48 * 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })
const noteId = /^n[1-9]\d{0,5}$/
const validMember = /^(?:manifest\.json|book\.json|source\.md|notes\/n[1-9]\d{0,5}\.md|figures\/[a-f0-9]{64}\.png)$/
const relations = new Set<string>([...RELATIONS, 'related_to', 'mentions', 'links_to'])
const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

function requireField(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Invalid .nbbook: ${message}.`)
}
function object(value: unknown): Record<string, unknown> {
  requireField(value && typeof value === 'object' && !Array.isArray(value), 'expected an object')
  return value as Record<string, unknown>
}
function string(value: unknown): string {
  requireField(typeof value === 'string', 'expected text')
  return value
}
function label(value: unknown): string {
  const text = string(value)
  requireField(text.trim() && !/[\r\n\0]/.test(text) && text.length <= 4096, 'invalid label')
  return text
}
function array(value: unknown): unknown[] {
  requireField(Array.isArray(value), 'expected a list')
  return value
}
function number(value: unknown, fraction = false): number | null {
  if (value == null) return null
  requireField(typeof value === 'number' && Number.isFinite(value) && value >= 0 &&
    (fraction ? value <= 1 : Number.isSafeInteger(value)), 'invalid measurement')
  return value
}

export function bookProvenance(raw: unknown): BookProvenance {
  const p = object(raw)
  const r = object(p.reading)
  const pdf = readPdfExtraction(r.pdf)
  requireField(r.pdf === undefined || (pdf && pdf.missing.length === r.missingTextPages), 'inconsistent PDF page coverage')
  requireField(r.mode == null || r.mode === 'full' || r.mode === 'sample', 'invalid reading mode')
  const focus = publicFocus(p.focus)
  return {
    ...(focus ? { focus } : {}),
    ...(p.sourceKind === 'vault' ? { sourceKind: 'vault' as const } : {}),
    reading: {
      ...(pdf ? { pdf } : {}),
      mode: r.mode ?? null, plannedSteps: number(r.plannedSteps),
      failedSteps: number(r.failedSteps), missingTextPages: number(r.missingTextPages),
      plannedCoverage: number(r.plannedCoverage, true), achievedCoverage: number(r.achievedCoverage, true)
    },
    stages: publicStageHistory(p.stages), windowWeight: number(p.windowWeight)
  }
}
function readCitation(raw: unknown): BookEvidence {
  const c = object(raw)
  const evidence: BookEvidence = { quote: string(c.quote) }
  requireField(evidence.quote.trim(), 'empty quotation')
  if (c.where !== undefined) evidence.where = string(c.where)
  if (c.span !== undefined) {
    const pair = array(c.span)
    const start = number(pair[0]), end = number(pair[1])
    requireField(pair.length === 2 && start !== null && end !== null && end > start, 'invalid quotation span')
    evidence.span = [start, end]
  }
  return evidence
}
function readEntry(raw: unknown): BookEntry {
  const n = object(raw)
  const id = string(n.id)
  requireField(noteId.test(id), 'invalid note ID')
  const kind = n.kind
  requireField(kind === 'concept' || kind === 'entity' || kind === 'claim' || kind === 'theme', 'unknown note kind')
  return { id, kind, title: label(n.title), citations: array(n.citations).map(readCitation),
    members: array(n.members).map(string), links: array(n.links).map(rawLink => {
      const l = object(rawLink), relation = string(l.relation)
      requireField(relations.has(relation), 'unknown note relationship')
      return { relation, target: string(l.target) }
    })
  }
}
function readFigures(raw: unknown): FigureRef[] {
  const placements = array(raw)
  requireField(placements.length <= 1024, 'too many figure placements')
  return placements.map(item => {
    const ref = object(item)
    requireField(ref.ext === 'png' && /^[a-f0-9]{64}$/.test(string(ref.id)), 'invalid figure ID')
    return { id: string(ref.id), ext: 'png', label: label(ref.label), location: label(ref.location),
      ...(ref.caption !== undefined ? { caption: string(ref.caption) } : {}) }
  })
}
export interface BookBundle {
  book: PortableBook
  /** Keyed by SHA-256 of the metadata-free PNG. */
  images: Record<string, Uint8Array>
}
function verifyEntries(notes: BookEntry[]): void {
  const ids = new Set(notes.map(n => n.id))
  requireField(ids.size === notes.length, 'duplicate note ID')
  for (const n of notes) {
    requireField(n.links.every(l => ids.has(l.target)) && n.members.every(m => ids.has(m)), 'unknown linked note')
  }
}
function checkFigure(ref: FigureRef, bytes?: Uint8Array): asserts bytes is Uint8Array {
  requireField(bytes && matchesFigure(bytes, ref), 'missing or mismatched figure')
  const dims = figureImageDimensions(bytes)!
  requireField(dims[1] > 0 && dims[2] > 0 && dims[1] * dims[2] <= 32_000_000 &&
    completeFigureImage(bytes, ref.ext), 'invalid image')
  // v1 carries bare pixel data. Reject metadata, trailers and animation.
  const png = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 8; i < png.length; i += 12 + png.readUInt32BE(i)) {
    requireField(pixelChunks.has(png.toString('ascii', i + 4, i + 8)), 'unexpected image metadata')
  }
}
export function encodeBook({ book, images }: BookBundle): Uint8Array {
  const notes = book.notes.map(readEntry), figures = readFigures(book.figures)
  verifyEntries(notes)
  const payload: Record<string, Uint8Array> = { 'book.json': strToU8(JSON.stringify({ notes, figures })) }
  for (const n of notes) payload[`notes/${n.id}.md`] = strToU8(string(book.bodies[n.id]))
  if (book.source !== undefined) payload['source.md'] = strToU8(book.source)
  for (const ref of figures) {
    const name = figurePath(ref)
    if (payload[name]) continue
    checkFigure(ref, images[ref.id])
    payload[name] = images[ref.id]
  }
  const checksums = Object.fromEntries(Object.entries(payload).map(([name, bytes]) => [name, digest(bytes)]))
  const provenance = bookProvenance(book.provenance)
  const manifest = { format: FORMAT, version: 1, title: label(book.title),
    provenance: { ...provenance, stages: storeStages(provenance.stages, true) }, checksums }
  payload['manifest.json'] = strToU8(JSON.stringify(manifest))
  const all = Object.values(payload)
  requireField(all.length <= 20000 && all.every(b => b.length <= MEMBER_LIMIT) &&
    all.reduce((sum, b) => sum + b.length, 0) <= EXPANDED_LIMIT, 'contents exceed the package size limit')
  const bytes = zipSync(payload, { level: 6, mtime: new Date(1980, 0, 1), os: 0, attrs: 0 })
  requireField(bytes.length <= BOOK_ARCHIVE_LIMIT, 'file exceeds the download size limit')
  return bytes
}
export function decodeBook(bytes: Uint8Array): BookBundle {
  requireField(bytes.length >= 22 && bytes.length <= BOOK_ARCHIVE_LIMIT, 'invalid archive size')
  const seen = new Set<string>()
  let expanded = 0
  const files = unzipSync(bytes, { filter: f => {
    expanded += f.originalSize
    requireField(validMember.test(f.name) && !seen.has(f.name), 'unexpected or duplicate file name')
    requireField(seen.size < 20000 && f.originalSize <= MEMBER_LIMIT && expanded <= EXPANDED_LIMIT &&
      (f.compression === 8 || (f.compression === 0 && f.size === f.originalSize)), 'invalid member size or compression')
    seen.add(f.name)
    return true
  } })
  const readJson = (name: string): Record<string, unknown> => {
    requireField(files[name], `missing ${name}`)
    return object(JSON.parse(decoder.decode(files[name])))
  }
  const manifest = readJson('manifest.json')
  requireField(manifest.format === FORMAT && manifest.version === 1, 'unrecognized format or version')
  const checks = object(manifest.checksums)
  requireField(Object.keys(checks).length === seen.size - 1, 'checksum list does not match files')
  for (const name of seen) {
    if (name !== 'manifest.json') requireField(checks[name] === digest(files[name]), 'checksum mismatch')
  }
  const data = readJson('book.json'), notes = array(data.notes).map(readEntry), figures = readFigures(data.figures)
  verifyEntries(notes)
  const expected = new Set(['book.json', 'manifest.json'])
  const bodies: Record<string, string> = {}, images: Record<string, Uint8Array> = {}
  for (const n of notes) {
    const name = `notes/${n.id}.md`
    requireField(files[name], 'missing note')
    expected.add(name)
    bodies[n.id] = decoder.decode(files[name])
  }
  for (const ref of figures) {
    const name = figurePath(ref)
    if (expected.has(name)) continue
    expected.add(name)
    checkFigure(ref, files[name])
    images[ref.id] = files[name]
  }
  if (files['source.md']) expected.add('source.md')
  requireField(seen.size === expected.size, 'unreferenced files')
  return { book: { title: label(manifest.title), provenance: bookProvenance(manifest.provenance),
    notes, figures, bodies, ...(files['source.md'] ? { source: decoder.decode(files['source.md']) } : {}) }, images }
}
