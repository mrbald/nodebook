import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { createCanvas } from '@napi-rs/canvas'
import { encodeBook, decodeBook, type BookBundle } from './bookArchive'
import { runDir } from './artifact'
import { cleanBookFigure } from './bookImage'
import { readStageHistory, stageRecorder } from './provenance'
import { createHash } from 'node:crypto'
import { buildExtractionPrompt } from './extract'
import { themeNamingPrompt } from './themes'
import { crc32 } from 'node:zlib'

function fixture(): BookBundle {
  return { images: {}, book: {
    title: 'Book', figures: [], provenance: { reading: { mode: null, plannedSteps: 2, failedSteps: 0,
      missingTextPages: null, plannedCoverage: null, achievedCoverage: 1 }, stages: [], windowWeight: null },
    source: '😀 north', bodies: { n1: '[[n2]]', n2: '' }, notes: [
      { id: 'n1', title: 'Same', kind: 'claim', links: [{ relation: 'about', target: 'n2' }], members: [],
        citations: [{ quote: 'north', where: 'Page 1', span: [2, 7] }] },
      { id: 'n2', title: 'Same', kind: 'theme', links: [], members: ['n1'], citations: [] }
    ]
  } }
}

describe('portable book archive', () => {
  it('preserves graph identity and produces byte-identical archives with fixed ZIP headers', () => {
    const bundle = fixture()
    const bytes = encodeBook(bundle)
    expect(bytes).toEqual(encodeBook(bundle))
    expect(decodeBook(bytes)).toEqual(bundle)
    expect([...Buffer.from(bytes).subarray(10, 14)]).toEqual([0, 0, 33, 0])
  })
  it('detects a changed payload, an extra file, traversal, and a newer manifest', () => {
    const files = unzipSync(encodeBook(fixture()))
    expect(() => decodeBook(zipSync({ ...files, 'notes/n1.md': strToU8('replaced') }))).toThrow('checksum')
    expect(() => decodeBook(zipSync({ ...files, 'source.md.bak': new Uint8Array() }))).toThrow('file name')
    expect(() => decodeBook(zipSync({ ...files, '../notes.md': new Uint8Array() }))).toThrow('file name')
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']))
    expect(() => decodeBook(zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify({ ...manifest, version: 2 })) })))
      .toThrow('version')
  })
  it('excludes image metadata before hashing and preserves the exact reviewed pixels', async () => {
    const canvas = createCanvas(3, 2)
    canvas.getContext('2d').fillRect(1, 0, 1, 1)
    const input = await canvas.encode('png')
    const payload = Buffer.from('tEXtAuthor\0private-person')
    const len = Buffer.alloc(4), crc = Buffer.alloc(4)
    len.writeUInt32BE(payload.length - 4); crc.writeUInt32BE(crc32(payload))
    const seeded = Buffer.concat([input.subarray(0, 33), len, payload, crc, input.subarray(33)])
    const clean = await cleanBookFigure(seeded)
    expect(clean).toEqual(await cleanBookFigure(input))
    expect(Buffer.from(clean.bytes).includes('private-person')).toBe(false)
    const bundle = fixture()
    bundle.book.figures = [{ id: clean.id, ext: clean.ext, label: 'Figure 1', location: 'Page 1' }]
    bundle.images = { [clean.id]: clean.bytes }
    expect(decodeBook(encodeBook(bundle)).book.figures).toEqual(bundle.book.figures)
  })
})

describe('model stage history', () => {
  let vault: string
  beforeEach(() => { vault = mkdtempSync(join(tmpdir(), 'nbbook-history-')); mkdirSync(runDir(vault, 'book'), { recursive: true }) })
  afterEach(() => rmSync(vault, { recursive: true, force: true }))
  it('carries the built-in interpolation and retry wording through the archive', () => {
    const record = stageRecorder(vault, 'book', { kind: 'codex-cli', model: 'gpt-6.2-sol' }, 'unknown', '0.2.1')
    record('extraction'); record('theme-naming')
    const bundle = fixture()
    const [extractionNow, themesNow] = readStageHistory(vault, 'book')
    const { template, ...oldStage } = extractionNow
    expect(template).toBeDefined()
    bundle.book.provenance.stages = [{ ...oldStage, attempt: 1, templateVersion: 1 },
      { ...extractionNow, attempt: 2 }, { ...themesNow, attempt: 2 }]
    const [historical, extraction, themes] = decodeBook(encodeBook(bundle)).book.provenance.stages
    expect(historical.templateVersion).toBe(1)
    expect(themes.templateVersion).toBe(1)
    expect(extraction.templateVersion).toBe(2)
    const prompt = extraction.template!
    const registry = 'Known concepts so far — reuse these exact titles and link to them when the text discusses them:\n- Example concept'
    expect({
      system: prompt.system.replace('{{GROUNDED_TITLE}}', 'Example concept'),
      user: prompt.user
        .replace('{{OPTIONAL_READING_FOCUS}}', 'Focus example')
        .replace('{{CHUNK_ID}}', '7')
        .replace('{{OPTIONAL_HEADING}}', 'Heading')
        .replace('{{SOURCE_CHUNK_TEXT}}', 'Chunk')
    }).toEqual(buildExtractionPrompt([{ chunkId: 7, heading: 'Heading', text: 'Chunk' }], { focus: 'Focus example', registry }))
    expect(prompt.repair.assistant).toBe('{{PRIOR_REPLY_PREFIX_UP_TO_800_UTF16_CODE_UNITS}}')
    expect(prompt.repair.user).toBe('That was not valid JSON in the required shape. Reply with ONLY the JSON object, nothing else.')
    const naming = themes.template!
    expect({
      system: naming.system,
      user: naming.user.replace('{{GROUP_COUNT}}', '1')
        .replace('{{GROUP_INDEX}}', '0').replace('{{MEMBER_TITLE}}', 'Title').replace('{{OPTIONAL_MEMBER_SUMMARY}}', 'Summary')
    }).toEqual(themeNamingPrompt([{ members: [{ title: 'Title', summary: 'Summary' }] }]))
    expect(themes.themeSample).toEqual({ selection: 'medoid-spread', maxMembers: 8, maxSummaryLength: 140 })
    const oldPrompt = historical.template!
    const addition = ' When a condition, exception, or mechanism changes the meaning of a claim, state it in the summary and cite the passage that supports it. Read each proposed link as a sentence from this item through the relation to the target; include it only if the cited passage supports that sentence in that direction.'
    expect(oldPrompt.system).toBe(prompt.system)
    expect(oldPrompt.repair).toEqual(prompt.repair)
    expect(prompt.user).toBe(oldPrompt.user.replace(' Each item needs', addition + ' Each item needs'))
    for (const template of [oldPrompt, prompt, naming]) {
      const bytes = JSON.stringify([template.system, template.user, template.repair.assistant, template.repair.user])
      expect(template.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
    }
    expect([oldPrompt.sha256, naming.sha256]).toMatchInlineSnapshot(`
      [
        "ff403c461b7ea75466991faaae819b22af72402fb32feeed539933bee15fd0d3",
        "e00a7c0274fe839ed9f6dee8863e2ccf6703179ec9697ae7f840b4c9fd551593",
      ]
    `)
    expect(prompt.sha256).toMatchInlineSnapshot(`"64285e23e75697f03f3c99666ee2f48d0b888d7b1267297bbbd846a077b2a0d8"`)
  })

  it('recovers identifiable historical templates and discards forged prompt strings', () => {
    const record = stageRecorder(vault, 'book', { kind: 'codex-cli', model: 'gpt-6.2-sol' }, 'unknown', '0.2.1')
    record('theme-naming')
    const [known] = readStageHistory(vault, 'book')
    const path = join(runDir(vault, 'book'), 'stages.json')
    const [recorded] = JSON.parse(readFileSync(path, 'utf8'))
    expect(recorded.template).toBeUndefined()
    expect(recorded.templateSha256).toBe(known.template?.sha256)
    writeFileSync(path, JSON.stringify([{ ...recorded, templateSha256: 'f'.repeat(64) }]))
    expect(readStageHistory(vault, 'book')[0].template).toBeUndefined()
    const files = unzipSync(encodeBook(fixture()))
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']))
    const { template, themeSample, ...historical } = known
    expect(themeSample).toBeDefined()
    manifest.provenance.stages = [
      historical,
      { ...historical, templateVersion: undefined },
      { ...known, template: { ...template, user: 'FORGED_PRIVATE_PROMPT' } },
      { ...known, template: null },
      { ...known, themeSample: { ...themeSample, selection: 'FORGED_MODE' } },
      { ...known, themeSample: undefined },
      { ...historical, templateSha256: known.template?.sha256 },
      { ...historical, stage: 'extraction', templateVersion: 2 }
    ]
    const book = decodeBook(zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify(manifest)) }))
    const [old, unknown, forged, invalid, unknownSelection, missingSelection, hashedSelection, unpinnedV2] = book.book.provenance.stages
    expect(old.template).toEqual(template)
    expect(old.themeSample?.selection).toBe('first')
    expect([unknown, forged, invalid, unpinnedV2].every(stage => !stage.template && !stage.templateVersion && !stage.themeSample)).toBe(true)
    expect([unknownSelection, missingSelection, hashedSelection].every(stage =>
      stage.template && !stage.themeSample)).toBe(true)
    expect(decodeBook(encodeBook(book))).toEqual(book)
    expect(JSON.stringify(decodeBook(encodeBook(book)))).not.toMatch(/FORGED_PRIVATE_PROMPT|FORGED_MODE/)
  })

  it('retains distinct attempts, only the stages reached, and only public metadata', () => {
    const cfg = { kind: 'openai-compat' as const, model: 'gpt-6.2-sol/private-person',
      baseUrl: 'https://private-person.example', apiKey: 'PRIVATE-KEY' }
    const first = stageRecorder(vault, 'book', cfg, 'private-embedding', '0.2.1')
    first('extraction'); first('extraction')
    const resume = stageRecorder(vault, 'book', { kind: 'codex-cli', model: 'gpt-6.2-astra' }, 'Xenova/multilingual-e5-base', '0.2.1')
    resume('extraction'); resume('grouping'); resume('grouping', { model: 'Xenova/multilingual-e5-base', engineVersion: '4.3.2' }); resume('theme-naming')
    const entries = readStageHistory(vault, 'book')
    expect(entries.map(row => [row.attempt, row.stage, row.model])).toEqual([
      [1,'extraction','custom'], [2,'extraction','gpt-6.2-astra'], [2,'grouping','Xenova/multilingual-e5-base'],
      [2,'theme-naming','gpt-6.2-astra']
    ])
    expect(entries[2].engineVersion).toBe('4.3.2')
    // Simulate a hand-edited sidecar from an older build.
    writeFileSync(join(runDir(vault, 'book'), 'stages.json'), JSON.stringify(entries.map(row => ({
      ...row, token: cfg.apiKey, hostname: cfg.baseUrl, model: cfg.model, appVersion: '0.2.1-private-person'
    }))))
    const bundle = fixture()
    bundle.book.provenance.stages = readStageHistory(vault, 'book')
    const files = unzipSync(encodeBook(bundle))
    const plain = Object.values(files).map(b => Buffer.from(b).toString('utf8')).join('')
    expect(plain).not.toMatch(/private-person|PRIVATE-KEY/)
    expect(plain).toContain('"appVersion":"unknown"')
  })
})
