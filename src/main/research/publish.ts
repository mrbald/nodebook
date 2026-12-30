import { existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { RESEARCH_MODEL, type ResearchPreview, type ResearchRequest } from '../../shared/research'
import { comparisonQuestions, coverageSummary } from '../../shared/researchNavigation'
import { localDirectory } from '../distill/figureFiles'
import { checkVaultRoot } from '../paths'
import type { CapturedSource } from './capture'

type Result = Pick<ResearchPreview, 'findings' | 'gaps' | 'startHere' | 'coverage'> & { sources: CapturedSource[] }

function namePart(value: string): string {
  return Array.from(value.normalize('NFC').replace(/[^\p{L}\p{N} -]+/gu, ' ')
    .replace(/\s+/gu, ' ').trim()).slice(0, 48).join('').trim() || 'Topic'
}

/** Model prose and website titles are text. Only the app creates actionable links. */
function prose(value: string): string {
  return value.replace(/\s+/gu, ' ').trim().replace(/([\\`*_{}[\]()<>#!|~:+&])/g, '\\$1')
}

function sourceHeader(title: string, url: string, capturedAt: string, text: string) {
  const runs = text.match(/^ {0,3}~+/gm) ?? []
  const fence = '~'.repeat(runs.reduce((n, run) => Math.max(n, run.trimStart().length + 1), 3))
  const prefix = `---\nkind: document\ndocument: ${JSON.stringify(url)}\n---\n\n# ${prose(title)}\n\n[Open source website](<${url}>)\n\nCaptured ${capturedAt}.\n\n${fence}text\n`
  return { prefix, fence }
}

/** Is this one of the pages written below that do not say so in a `kind:` line? */
export function isResearchPage(path: string): boolean {
  return /^(?:Overview|(?:Branch|Compare) \d+ - .+)\.md$/i.test(basename(path)) &&
    existsSync(join(dirname(path), '.sources', 'manifest.json'))
}

/** Build in a private dot-folder. One rename makes the complete notebook visible to the vault. */
export function publishResearch(root: string, identity: string, id: string, request: ResearchRequest, result: Result): string {
  checkVaultRoot(root, identity)
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) throw new Error('Invalid research ID.')
  const parent = join(root, 'Research')
  if (!localDirectory(root, parent, true)) throw new Error('The Research folder must be inside this vault.')
  const folder = join(parent, `${namePart(request.topic)} - ${id}`)
  if (lstatSync(folder, { throwIfNoEntry: false })) throw new Error('A research folder already exists with this name.')
  const draft = mkdtempSync(join(parent, '.preparing-'))
  const write = (path: string, data: Buffer | string): void => writeFileSync(join(draft, path), data, { flag: 'wx', mode: 0o600 })
  try {
    mkdirSync(join(draft, '.sources'), { mode: 0o700 })
    const sources = result.sources.map((source, i) => {
      const name = `Source ${i + 1} - ${namePart(source.title)}`
      const { prefix, fence } = sourceHeader(source.title, source.url, source.capturedAt, source.text)
      const original = `.sources/${i + 1}.bin`
      write(original, source.raw)
      write(name + '.md', prefix + source.text + '\n' + fence + '\n')
      return { name, offset: prefix.length, original, url: source.url, requestedUrl: source.requestedUrl,
        title: source.title, capturedAt: source.capturedAt, contentType: source.contentType, mime: source.mime, encoding: source.encoding, sha256: source.sha256 }
    })
    const groupedPages = request.branchMode === 'all' && result.coverage !== undefined
    const branches = new Map([...new Set(result.findings.map(f => f.branch))].map((branch, i) =>
      [branch, `Branch ${i + 1} - ${namePart(branch)}`] as const))
    const questions = new Map(comparisonQuestions(result.findings).map((question, i) =>
      [question, `Compare ${i + 1} - ${namePart(question)}`] as const))
    const groups = new Map<string, string[]>()
    const comparisons = new Map<string, Map<string, string[]>>()
    let startingPoint: string | undefined
    for (const [i, finding] of result.findings.entries()) {
      const source = sources[finding.sourceIndex]
      if (!source || result.sources[finding.sourceIndex].text.slice(finding.start, finding.end) !== finding.quote) {
        throw new Error('A finding no longer matches its source. Run the research again.')
      }
      const name = `Finding ${i + 1} - ${namePart(finding.claim)}`
      const start = source.offset + finding.start
      const end = source.offset + finding.end
      const sentence = finding.claim.replace(/\s+/gu, ' ').trim()
      const heading = sentence.length > 96 ? sentence.slice(0, 92).replace(/\s+\S*$/, '') + '…' : sentence
      const lines = [
        '---', 'kind: claim', `source: ${source.name}`, 'cite:', '  - chunk: 0', `    span: ${start}-${end}`,
        '    where: ' + JSON.stringify(source.title), '    quote: ' + JSON.stringify(finding.quote), '---', '',
        '# ' + prose(heading), '', 'Topic: ' + prose(finding.branch), '',
        ...(sentence !== heading ? [prose(sentence), ''] : []),
        '> ' + prose(finding.quote), '', `Source: [[${source.name}]]`, ''
      ]
      if (groupedPages) {
        lines.push(`Branch: [[${branches.get(finding.branch)}]]`)
        const comparison = finding.aspect && questions.get(finding.aspect)
        if (comparison) lines.push(`Compare: [[${comparison}]]`)
      }
      write(name + '.md', lines.join('\n'))
      if (i === result.startHere) startingPoint = prose(sentence) + ` See [[${name}]].`
      const entries = groups.get(finding.branch) ?? []
      const entry = `- [[${name}]] · ${prose(finding.claim)}`
      entries.push(entry)
      groups.set(finding.branch, entries)
      if (groupedPages && finding.aspect && questions.has(finding.aspect)) {
        const byBranch = comparisons.get(finding.aspect) ?? new Map<string, string[]>()
        const matches = byBranch.get(finding.branch) ?? []
        matches.push(entry)
        byBranch.set(finding.branch, matches)
        comparisons.set(finding.aspect, byBranch)
      }
    }
    const overview = ['# ' + prose(request.topic), '']
    if (request.scope) overview.push(prose(request.scope), '')
    if (request.branch) overview.push('Follow-up branch: ' + prose(request.branch), '')
    if (startingPoint) overview.push('## Start here', '', startingPoint, '')
    if (groupedPages && result.coverage) {
      const { coverage } = result
      overview.splice(2, 0, `${result.findings.length} cited findings from ${sources.length} captured sources. ${coverageSummary(coverage)}`, '')
      if (comparisons.size) overview.push('## Compare by question', '')
      for (const [question, byBranch] of comparisons) {
        const page = questions.get(question)!
        overview.push(`- [[${page}]] · ${prose(question)}`)
        const lines = ['# ' + prose(question), '']
        for (const [branch, items] of byBranch) lines.push('## ' + prose(branch), '', ...items, '')
        lines.push('Back to [[Overview]]', '')
        write(page + '.md', lines.join('\n'))
      }
      if (comparisons.size) overview.push('')
      overview.push('## Explore branches', '')
      for (const [branch, items] of groups) {
        const page = branches.get(branch)!
        overview.push(`- [[${page}]] · ${items.length} ${items.length === 1 ? 'finding' : 'findings'}`)
        const lines = ['# ' + prose(branch), '', ...items, '']
        const related = [...comparisons].filter(([, byBranch]) => byBranch.has(branch))
        if (related.length) {
          lines.push('## Compare with other branches', '', ...related.map(([q]) => `- [[${questions.get(q)}]] · ${prose(q)}`), '')
        }
        lines.push('Back to [[Overview]]', '')
        write(page + '.md', lines.join('\n'))
      }
      overview.push('')
      if (coverage.uncovered.length) overview.push('## Branches without cited findings', '', ...coverage.uncovered.map(b => '- ' + prose(b)), '')
      if (coverage.deferred.length) overview.push('## Still to explore', '', ...coverage.deferred.map(b => '- ' + prose(b)), '')
    } else {
      for (const [branch, items] of groups) overview.push('## ' + prose(branch), '', ...items, '')
    }
    if (result.gaps.length) overview.push('## Open questions and limits', '', ...result.gaps.map(gap => '- ' + prose(gap)), '')
    overview.push('## Captured sources', '', ...sources.map(s => `- [[${s.name}]]`), '')
    write('Overview.md', overview.join('\n'))
    write('.sources/manifest.json', JSON.stringify({ version: 1, request, provider: 'codex-cli',
      requestedModel: RESEARCH_MODEL, sources, findings: result.findings, startHere: result.startHere, coverage: result.coverage, gaps: result.gaps }, null, 2) + '\n')
    checkVaultRoot(root, identity)
    if (!localDirectory(root, parent)) throw new Error('The Research folder changed.')
    renameSync(draft, folder)
    return join(folder, 'Overview.md')
  } catch (error) {
    if (localDirectory(root, draft)) rmSync(draft, { recursive: true, force: true })
    throw error
  }
}
