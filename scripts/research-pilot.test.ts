import { randomUUID, createHash } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { ResearchCommands } from '../src/main/research/commands'
import { codexResearchDependencies } from '../src/main/research/codex'
import { scanVault } from '../src/main/vaultListing'
import { parseCitations } from '../src/shared/markdown/noteCitations'

// Opt-in: spends signed-in Codex quota and retains a temporary vault for human review.
// NODEBOOK_LIVE_RESEARCH=1 npx vitest run --config vitest.eval.config.ts scripts/research-pilot.test.ts --reporter=verbose
it.skipIf(process.env.NODEBOOK_LIVE_RESEARCH !== '1')('saves a driving licence pilot with exact citations to official sources', async () => {
  const root = mkdtempSync(join(tmpdir(), 'Nodebook-Licence-'))
  const commands = new ResearchCommands(root, codexResearchDependencies())
  try {
    const id = randomUUID()
    const preview = await commands.run(id, {
      topic: 'Getting a first car driving licence in Great Britain',
      branchMode: 'choose', scope: ''
    }, (progress) => console.log(progress.phase, progress.done, '/', progress.total))
    const path = commands.save(id)
    console.log('Pilot vault:', root, 'Overview:', path, 'Sources:', preview.sources.length,
      'Findings:', preview.findings.length, 'Gaps:', preview.gaps.length)
    expect(preview.findings.some(finding => {
      const host = new URL(preview.sources[finding.sourceIndex].url).hostname
      return /(^|\.)gov\.uk$/.test(host)
    })).toBe(true)
    // A generic description of the tests can miss this earlier prerequisite.
    // Check the cited words, not the prose.
    expect(preview.findings.some(finding => {
      const host = new URL(preview.sources[finding.sourceIndex].url).hostname
      return /(^|\.)gov\.uk$/.test(host) && /provisional\s+(driving\s+)?licence/iu.test(finding.quote)
    }), 'an official passage about the provisional licence').toBe(true)
    const { files } = await scanVault(root)
    const citations = files.flatMap(file => parseCitations(readFileSync(file.path, 'utf8')))
    expect(citations).toHaveLength(preview.findings.length)
    for (const cite of citations) {
      const source = files.find(file => file.name === cite.source)
      expect(source).toBeDefined()
      expect(readFileSync(source!.path, 'utf8').slice(cite.start, cite.end)).toBe(cite.quote)
    }
    const folder = dirname(path)
    const manifest = JSON.parse(readFileSync(join(folder, '.sources', 'manifest.json'), 'utf8'))
    for (const source of manifest.sources) {
      expect(createHash('sha256').update(readFileSync(join(folder, source.original))).digest('hex')).toBe(source.sha256)
    }
  } finally {
    commands.close()
  }
}, 750_000)
