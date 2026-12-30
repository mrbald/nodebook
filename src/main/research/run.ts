import {
  RESEARCH_MAX_BRANCHES, RESEARCH_MAX_SOURCES, RESEARCH_MAX_SOURCES_PER_BRANCH,
  type ResearchCoverage, type ResearchFinding, type ResearchProgress, type ResearchRequest
} from '../../shared/research'
import type { CapturedSource } from './capture'

const EXCERPT_LENGTH = 16_000
const NAVIGATION_QUOTES = new Set([
  'menu',
  'skip to content',
  'skip to main content',
  'skip navigation',
  'loading content',
  'please enable javascript to continue'
])

/** A completed branch turn without a usable response. Other branches can still run. */
export class UnusableBranchReply extends Error {}

export interface ResearchExcerpt {
  sourceIndex: number
  url: string
  title: string
  text: string
  cropped: boolean
}

export interface ResearchDependencies {
  discover(request: ResearchRequest, signal: AbortSignal): Promise<unknown>
  plan?(request: ResearchRequest, signal: AbortSignal): Promise<unknown>
  discoverBranch?(request: ResearchRequest, branch: string, dimensions: string[], signal: AbortSignal): Promise<unknown>
  capture(url: string, signal: AbortSignal): Promise<CapturedSource>
  synthesize(
    request: ResearchRequest,
    branches: string[],
    excerpts: ResearchExcerpt[],
    signal: AbortSignal,
    dimensions?: string[]
  ): Promise<unknown>
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function strings(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return []
  const clean = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, maxLength))
    .filter(Boolean)
  return [...new Set(clean)].slice(0, maxItems)
}

export function normalizeResearchUrl(candidate: string): string | null {
  if (candidate.length > 4096) return null
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

function leads(value: unknown, limit: number): string[] {
  const unique = new Set<string>()
  for (const candidate of Array.isArray(value) ? value : []) {
    const url = typeof candidate === 'string' && normalizeResearchUrl(candidate)
    if (url) unique.add(url)
    if (unique.size === limit) break
  }
  return [...unique]
}

type ProgressReporter = (progress: ResearchProgress) => void

interface VerifiedBatch {
  findings: ResearchFinding[]
  startHere?: number
}

interface ResearchResult extends VerifiedBatch {
  sources: CapturedSource[]
  gaps: string[]
  coverage: ResearchCoverage
}

function coverageFor(branches: string[], findings: ResearchFinding[], deferred: string[]): ResearchCoverage {
  const verified = new Set(findings.map(finding => finding.branch))
  return {
    covered: branches.filter(branch => verified.has(branch)),
    uncovered: branches.filter(branch => !verified.has(branch)),
    deferred
  }
}

function recordDiscardedLeads(discovery: Record<string, unknown>, gaps: string[], branch?: string): void {
  const count = discovery.discarded
  if (typeof count === 'number' && Number.isSafeInteger(count) && count > 0) {
    const suffix = branch ? ` for ${branch}` : ''
    gaps.push(`${count} proposed source leads${suffix} were absent from the native search results or had unusable URLs.`)
  }
}

async function captureBatch(
  urls: string[],
  deps: ResearchDependencies,
  signal: AbortSignal,
  gaps: string[],
  report: ProgressReporter,
  cache: Map<string, CapturedSource>,
  branch?: string
): Promise<CapturedSource[]> {
  const sources = new Set<CapturedSource>()
  const progress = (done: number) => report({ phase: 'capturing', done, total: urls.length, ...(branch ? { branch } : {}) })
  progress(0)
  for (const [index, url] of urls.entries()) {
    signal.throwIfAborted()
    try {
      let source = cache.get(url)
      if (!source) {
        const captured = await deps.capture(url, signal)
        signal.throwIfAborted()
        // If two leads resolve to the same page, verify against the exact text we will publish.
        source = cache.get(captured.url) ?? captured
        cache.set(captured.url, source)
        cache.set(url, source)
      }
      sources.add(source)
    } catch (reason) {
      signal.throwIfAborted()
      const detail = reason instanceof Error ? reason.message.slice(0, 240) : 'The page could not be read.'
      gaps.push(`Source capture failed for ${new URL(url).hostname} (lead ${index + 1}${branch ? ` for ${branch}` : ''}): ${detail}`)
    }
    progress(index + 1)
  }
  signal.throwIfAborted()
  return [...sources]
}

async function synthesizeBatch(
  request: ResearchRequest,
  branches: string[],
  sources: CapturedSource[],
  deps: ResearchDependencies,
  signal: AbortSignal,
  gaps: string[],
  dimensions?: string[]
): Promise<VerifiedBatch> {
  const excerpts = sources.map((source, sourceIndex): ResearchExcerpt => ({
    sourceIndex,
    url: source.url,
    title: source.title,
    text: source.text.slice(0, EXCERPT_LENGTH),
    cropped: source.text.length > EXCERPT_LENGTH
  }))
  for (const excerpt of excerpts) {
    if (excerpt.cropped) {
      const label = dimensions ? excerpt.url.slice(0, 240) : `source ${excerpt.sourceIndex + 1}`
      gaps.push(`Only the first ${EXCERPT_LENGTH} characters of ${label} were available to synthesis.`)
    }
  }

  signal.throwIfAborted()
  const synthesis = record(await deps.synthesize(request, branches, excerpts, signal, dimensions))
  signal.throwIfAborted()
  if (request.branchMode === 'all' && !Array.isArray(synthesis.findings))
    throw new UnusableBranchReply('The branch synthesis returned no findings list.')
  const findings: ResearchFinding[] = []
  const proposedFindings = Array.isArray(synthesis.findings) ? synthesis.findings.slice(0, 40) : []
  let startHere: number | undefined
  let discarded = 0
  for (const [index, item] of proposedFindings.entries()) {
    const { branch, claim, sourceIndex, quote, aspect } = record(item)
    if (typeof branch !== 'string' || !branches.includes(branch) ||
        typeof claim !== 'string' || !claim.trim() || claim.length > 1200 ||
        typeof sourceIndex !== 'number' || !Number.isInteger(sourceIndex) ||
        typeof quote !== 'string' || !quote.trim() || quote.length > 1500) {
      discarded++
      continue
    }
    const excerpt = excerpts[sourceIndex]
    const source = sources[sourceIndex]
    const start = excerpt?.text.indexOf(quote) ?? -1
    const cue = quote.trim().replace(/\s+/gu, ' ').replace(/[.!…]+$/u, '').toLowerCase()
    if (start < 0 || source.text.indexOf(quote, start + 1) >= 0 || NAVIGATION_QUOTES.has(cue)) {
      discarded++
      continue
    }
    const finding: ResearchFinding = { branch, claim: claim.trim(), sourceIndex, quote, start, end: start + quote.length }
    if (typeof aspect === 'string' && dimensions?.includes(aspect)) finding.aspect = aspect
    const duplicate = findings.findIndex((prior) => prior.branch === branch && prior.sourceIndex === sourceIndex &&
      prior.start === start && prior.end === finding.end && prior.claim === finding.claim)
    const verifiedIndex = duplicate < 0 ? findings.length : duplicate
    if (duplicate < 0) findings.push(finding)
    if (synthesis.startHere === index) startHere = verifiedIndex
  }
  if (discarded) gaps.push(`${discarded} proposed findings lacked verifiable evidence or used an out-of-scope branch.`)
  if (request.branchMode !== 'all') {
    for (const branch of coverageFor(branches, findings, []).uncovered) {
      gaps.push(`No verified finding for branch: ${branch}.`)
    }
  }
  gaps.push(...strings(synthesis.gaps, 12, 400))
  return { findings, ...(startHere === undefined ? {} : { startHere }) }
}

async function runBroadResearch(
  request: ResearchRequest,
  deps: ResearchDependencies,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<ResearchResult> {
  if (!deps.plan || !deps.discoverBranch) throw new Error('Broad research is unavailable.')
  report({ phase: 'planning', done: 0, total: 1 })
  const plan = record(await deps.plan(request, signal))
  signal.throwIfAborted()
  const names = new Map<string, string>()
  for (const label of strings(plan.branches, Infinity, 160)) {
    const name = label.replace(/\s+/gu, ' ')
    const key = name.toLowerCase()
    if (!names.has(key)) names.set(key, name)
  }
  const branches = [...names.values()].slice(0, RESEARCH_MAX_BRANCHES)
  const deferred = [...names.values()].slice(RESEARCH_MAX_BRANCHES)
  const attempted: string[] = []
  const dimensions = strings(plan.dimensions, 4, 200)
  if (!branches.length) throw new Error('Planning returned no research branches.')
  report({ phase: 'planning', done: 1, total: 1 })

  const cache = new Map<string, CapturedSource>()
  const sources: CapturedSource[] = []
  const sourceIndices = new Map<CapturedSource, number>()
  const findings: ResearchFinding[] = []
  const gaps: string[] = []
  let startHere: number | undefined
  let interruption: string | undefined
  for (const [index, branch] of branches.entries()) {
    signal.throwIfAborted()
    const progress = (phase: string, done: number) => report({ phase, done, total: branches.length, branch })
    attempted.push(branch)
    let discovered = false
    try {
      progress('discovering', index)
      const discovery = record(await deps.discoverBranch(request, branch, dimensions, signal))
      signal.throwIfAborted()
      if (!Array.isArray(discovery.urls)) throw new UnusableBranchReply('The branch search returned no source list.')
      discovered = true
      progress('discovering', index + 1)
      recordDiscardedLeads(discovery, gaps, branch)
      const urls = leads(discovery.urls, RESEARCH_MAX_SOURCES_PER_BRANCH)
      const captured = urls.length ? await captureBatch(urls, deps, signal, gaps, report, cache, branch) : []
      if (captured.length) {
        progress('synthesizing', index)
        const batch = await synthesizeBatch(request, [branch], captured, deps, signal, gaps, dimensions)
        if (startHere === undefined && batch.startHere !== undefined) startHere = findings.length + batch.startHere
        for (const finding of batch.findings) {
          const source = captured[finding.sourceIndex]
          let sourceIndex = sourceIndices.get(source)
          if (sourceIndex === undefined) {
            sourceIndex = sources.length
            sources.push(source)
            sourceIndices.set(source, sourceIndex)
          }
          findings.push({ ...finding, sourceIndex })
        }
      }
      progress('synthesizing', index + 1)
    } catch (reason) {
      signal.throwIfAborted()
      const detail = reason instanceof Error ? reason.message.slice(0, 240) : 'The research provider could not complete the turn.'
      if (reason instanceof UnusableBranchReply) {
        gaps.push(`${branch}: ${detail}`)
        progress('synthesizing', index + 1)
        continue
      }
      interruption = `Research stopped during ${branch}. ${detail}`
      gaps.push(interruption)
      if (!discovered) attempted.pop()
      deferred.unshift(...branches.slice(discovered ? index + 1 : index))
      break
    } finally {
      // Keep cited original bytes and release uncited pages before capturing the next branch.
      for (const [url, source] of cache) {
        if (!sourceIndices.has(source)) cache.delete(url)
      }
    }
  }

  signal.throwIfAborted()
  const coverage = coverageFor(attempted, findings, deferred)
  if (!findings.length) {
    const names = deferred.length ? ` Deferred branches: ${deferred.join(', ')}.` : ''
    const uncovered = coverage.uncovered.length ? ` Uncovered branches: ${coverage.uncovered.join(', ')}.` : ''
    const detail = interruption || gaps.slice(0, 3).join(' ')
    throw new Error(`No research findings had a uniquely verifiable quote.${uncovered}${names}${detail ? ` ${detail}` : ''}`)
  }
  return { sources, findings, coverage, gaps: [...new Set(gaps)], ...(startHere === undefined ? {} : { startHere }) }
}

export async function runResearch(
  request: ResearchRequest,
  deps: ResearchDependencies,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<ResearchResult> {
  signal.throwIfAborted()
  if (request.branchMode === 'all') return runBroadResearch(request, deps, signal, report)

  report({ phase: 'discovering', done: 0, total: 1 })
  const discovery = record(await deps.discover(request, signal))
  signal.throwIfAborted()
  const urls = leads(discovery.urls, RESEARCH_MAX_SOURCES)
  if (!urls.length) throw new Error('Discovery returned no valid public source leads.')
  const labels = strings(discovery.branches, Infinity, 160)
  const branches = labels.slice(0, RESEARCH_MAX_BRANCHES)
  const deferred = labels.slice(RESEARCH_MAX_BRANCHES)
  if (!branches.length) throw new Error('Discovery returned no research branches.')
  report({ phase: 'discovering', done: 1, total: 1 })

  const gaps: string[] = []
  if (deferred.length) gaps.push(`Discovery returned more than ${RESEARCH_MAX_BRANCHES} branches. The remaining branches were outside this run's synthesis limit.`)
  recordDiscardedLeads(discovery, gaps)
  const sources = await captureBatch(urls, deps, signal, gaps, report, new Map())
  if (!sources.length) throw new Error(`No public sources could be captured (${urls.length} attempted). ${gaps.join(' ')}`)
  report({ phase: 'synthesizing', done: 0, total: 1 })
  const batch = await synthesizeBatch(request, branches, sources, deps, signal, gaps)
  if (!batch.findings.length) throw new Error(`No research findings had a uniquely verifiable quote in the captured passages (${sources.length} sources captured).`)
  report({ phase: 'synthesizing', done: 1, total: 1 })
  return { ...batch, sources, gaps: [...new Set(gaps)], coverage: coverageFor(branches, batch.findings, deferred) }
}
