import { describe, expect, it, vi } from 'vitest'
import type { ResearchRequest } from '../../shared/research'
import type { CapturedSource } from './capture'
import { runResearch, type ResearchDependencies } from './run'

const request: ResearchRequest = { topic: 'Permits', branchMode: 'decide', scope: 'City center' }
const good = 'https://good.example/permit'
const broken = 'https://broken.example/permit'
const quote = 'Apply in person by Friday.'

const source = (url: string, text: string): CapturedSource => ({
  url,
  requestedUrl: url,
  title: 'Permit instructions',
  text,
  raw: Buffer.from(text),
  mime: 'text/plain',
  encoding: 'utf-8',
  contentType: 'text/plain',
  capturedAt: '2026-01-01T12:34:56.000Z',
  sha256: 'hash'
})

describe('research verification', () => {
  it('reports failed sources, cropped sources, rejected quotes and uncovered alternatives', async () => {
    const text = `🙂 ${quote} Menu Menu ${'a'.repeat(16_000)} Omitted footnote.`
    const synthesize = vi.fn<ResearchDependencies['synthesize']>().mockResolvedValue({
      findings: [
        { branch: 'In person', sourceIndex: 0, quote, claim: 'The in-person deadline is Friday.' },
        { branch: 'Online', sourceIndex: 0, quote: 'Omitted footnote.', claim: 'Hidden claim.' },
        { branch: 'Online', sourceIndex: 0, quote: 'Menu', claim: 'Repeated evidence.' },
        { branch: 'Missing', sourceIndex: 0, quote, claim: 'Wrong branch.' }
      ],
      gaps: ['Fee schedule unavailable.']
    })
    const capture = vi.fn<ResearchDependencies['capture']>()
      .mockImplementation((url) => url === good ? Promise.resolve(source(good, text)) : Promise.reject(new Error('failed')))
    const progress = vi.fn()
    const result = await runResearch(request, {
      async discover() {
        return { branches: ['In person', 'Online'], urls: [good, good + '#details', broken], discarded: 1 }
      },
      capture,
      synthesize
    }, new AbortController().signal, progress)
    expect(capture).toHaveBeenCalledTimes(2)
    expect(synthesize.mock.calls[0][1]).toEqual(['In person', 'Online'])
    expect(synthesize.mock.calls[0][2][0]).not.toHaveProperty('raw')
    expect(result.findings).toEqual([{
      branch: 'In person', sourceIndex: 0, quote, claim: 'The in-person deadline is Friday.',
      start: 3, end: 3 + quote.length
    }])
    expect(result.sources[0].text).toBe(text)
    expect(result.gaps).toEqual([
      expect.stringContaining('1 proposed source lead'),
      expect.stringContaining('broken.example'),
      expect.stringContaining('first 16000 characters'),
      expect.stringContaining('3 proposed findings'),
      expect.stringContaining('No verified finding for branch: Online'),
      'Fee schedule unavailable.'
    ])
    expect(progress).toHaveBeenLastCalledWith({ phase: 'synthesizing', done: 1, total: 1 })
  })

  it('caps requests and rejects a run with zero verified findings', async () => {
    const capture = vi.fn((url: string) => Promise.resolve(source(url, quote)))
    await expect(runResearch(request, {
      async discover() {
        return { branches: ['Online'], urls: Array.from({ length: 8 }, (_, index) => good + index) }
      },
      capture,
      async synthesize() {
        return { findings: [{ branch: 'Online', sourceIndex: 0, quote: 'Made up quote.', claim: 'Wrong.' }] }
      }
    }, new AbortController().signal, vi.fn())).rejects.toThrow(/No research findings/)
    expect(capture).toHaveBeenCalledTimes(5)
  })

  it.each([
    { startHere: 1, expected: 0 },
    { startHere: 2, expected: 1 },
    { startHere: 3, expected: 0 },
    { startHere: 0, expected: undefined },
    { startHere: 4, expected: undefined },
    { startHere: '1', expected: undefined }
  ])('maps proposed start $startHere to verified index $expected', async ({ startHere, expected }) => {
    const prerequisite = { branch: 'Online', sourceIndex: 0, quote, claim: 'Apply by Friday.' }
    const followUp = 'Collect the permit in person.'
    const result = await runResearch(request, {
      async discover() {
        return { branches: ['Online'], urls: [good] }
      },
      async capture(url) {
        return source(url, `${quote} ${followUp}`)
      },
      async synthesize() {
        return {
          startHere,
          findings: [
            { ...prerequisite, quote: 'Made up quote.' },
            prerequisite,
            { ...prerequisite, quote: followUp, claim: 'Pick up the permit.' },
            prerequisite
          ]
        }
      }
    }, new AbortController().signal, vi.fn())
    expect(result.findings).toHaveLength(2)
    if (expected === undefined) expect(result).not.toHaveProperty('startHere')
    else expect(result.startHere).toBe(expected)
  })

  it('stops at cancellation even if an injected capture ignores the signal', async () => {
    const controller = new AbortController()
    const synthesize = vi.fn()
    await expect(runResearch(request, {
      async discover() {
        return { branches: ['Online'], urls: [good, broken] }
      },
      async capture(url) {
        controller.abort()
        return source(url, quote)
      },
      synthesize
    }, controller.signal, vi.fn())).rejects.toMatchObject({ name: 'AbortError' })
    expect(synthesize).not.toHaveBeenCalled()
  })
})

describe('broad research', () => {
  const broad: ResearchRequest = { topic: 'Afterlife', branchMode: 'all', scope: '' }
  const branches = ['Christianity', 'Judaism', 'Buddhism', 'Eastern Orthodoxy', 'Islam', 'Hinduism', 'Sikhism', 'Secular views']
  const dimensions = ['What follows death?', 'What shapes the outcome?']
  const urls = (...names: string[]) => names.map(name => `https://texts.example/${name}`)
  const [christian, jewishShell, jewishAlternative, buddhistShell, buddhistAlternative, orthodoxBlocked, orthodoxAlternative, shared] =
    urls('christianity', 'judaism-home', 'judaism-text', 'buddhism-home', 'buddhism-text', 'orthodox-blocked', 'orthodox-text', 'shared')
  const christianQuote = 'Verified passage from the Christianity fixture.'
  const jewishQuote = 'Verified passage from the Judaism fixture.'
  const buddhistQuote = 'Verified passage from the Buddhism fixture.'
  const orthodoxQuote = 'Verified passage from the Orthodoxy fixture.'

  it('recovers separate traditions through alternatives, remaps shared sources, and names deferred branches', async () => {
    const plan = vi.fn<NonNullable<ResearchDependencies['plan']>>().mockResolvedValue({
      branches: [branches[0], 'christianity', ...branches.slice(1), 'Jainism', 'Baháʼí Faith'],
      dimensions
    })
    const leads: Record<string, string[]> = {
      Christianity: [christian, shared],
      Judaism: [jewishShell, jewishAlternative, shared, ...urls('excess')],
      Buddhism: [buddhistShell, buddhistAlternative, jewishAlternative],
      'Eastern Orthodoxy': [orthodoxBlocked, orthodoxAlternative]
    }
    const discoverBranch = vi.fn<NonNullable<ResearchDependencies['discoverBranch']>>()
      .mockImplementation(async (_request, branch) => ({ urls: leads[branch] ?? [] }))
    const capture = vi.fn<ResearchDependencies['capture']>().mockImplementation(async url => {
      if (url === orthodoxBlocked) throw new Error('403 Forbidden')
      if (url === christian || url === shared) return source(christian, `${christianQuote} ${orthodoxQuote}`)
      if (url === jewishAlternative) return source(url, jewishQuote)
      if (url === buddhistAlternative) return source(url, '🙂 ' + buddhistQuote)
      if (url === orthodoxAlternative) return source(christian, 'The same URL now returns different content.')
      return source(url, 'Skip to main content\nMenu.\nEnable JavaScript.')
    })
    const synthesize = vi.fn<ResearchDependencies['synthesize']>().mockImplementation(async (_request, [branch]) => {
      switch (branch) {
        case 'Christianity':
          return { findings: [{ branch, claim: 'Christian finding', quote: christianQuote, sourceIndex: 0, aspect: dimensions[0] }] }
        case 'Judaism':
          return { startHere: 1, findings: [
            { branch, claim: 'Boilerplate', quote: 'Menu.', sourceIndex: 0 },
            { branch, claim: 'Jewish finding', quote: jewishQuote, sourceIndex: 1, aspect: dimensions[0] }
          ] }
        case 'Buddhism':
          return { findings: [{ branch, claim: 'Buddhist finding', quote: buddhistQuote, sourceIndex: 1, aspect: 'Unplanned' }] }
        default:
          return { findings: [{ branch, claim: 'Orthodox finding', quote: orthodoxQuote, sourceIndex: 0 }] }
      }
    })
    const discover = vi.fn()
    const progress = vi.fn()
    const result = await runResearch(broad, { plan, discover, discoverBranch, capture, synthesize },
      new AbortController().signal, progress)

    expect(plan).toHaveBeenCalledOnce()
    expect(discover).not.toHaveBeenCalled()
    expect(discoverBranch.mock.calls.map(([, branch]) => branch)).toEqual(branches)
    expect(synthesize.mock.calls.map(([, labels, , , comparison]) => [labels, comparison]))
      .toEqual(branches.slice(0, 4).map(branch => [[branch], dimensions]))
    expect(capture.mock.calls.map(([url]) => url)).toEqual([
      christian, shared, jewishShell, jewishAlternative, buddhistShell, buddhistAlternative, orthodoxBlocked, orthodoxAlternative
    ])
    expect(result.sources.map(({ url }) => url)).toEqual([christian, jewishAlternative, buddhistAlternative])
    expect(result.findings.map(({ branch, sourceIndex, aspect }) => [branch, sourceIndex, aspect])).toEqual([
      ['Christianity', 0, dimensions[0]], ['Judaism', 1, dimensions[0]], ['Buddhism', 2, undefined], ['Eastern Orthodoxy', 0, undefined]
    ])
    expect(result.findings[2].start).toBe(3)
    expect(result.startHere).toBe(1)
    expect(result.coverage).toEqual({
      covered: branches.slice(0, 4), uncovered: branches.slice(4), deferred: ['Jainism', 'Baháʼí Faith']
    })
    expect(result.gaps).toEqual(expect.arrayContaining([expect.stringContaining('403 Forbidden')]))
    expect(progress).toHaveBeenCalledWith({ phase: 'capturing', done: 3, total: 3, branch: 'Judaism' })
    expect(progress).toHaveBeenLastCalledWith({ phase: 'synthesizing', done: 8, total: 8, branch: 'Secular views' })
  })

  it.each(['discovery', 'synthesis'])('retains verified work after provider failure during %s', async phase => {
    const discoverBranch = vi.fn<NonNullable<ResearchDependencies['discoverBranch']>>()
      .mockResolvedValueOnce({ urls: [christian] })
    if (phase === 'discovery') discoverBranch.mockRejectedValueOnce(new Error('Sign in again.'))
    else discoverBranch.mockResolvedValueOnce({ urls: [christian] })
    const result = await runResearch(broad, {
      discover: vi.fn(),
      async plan() { return { branches, dimensions } },
      discoverBranch,
      async capture(url) { return source(url, christianQuote) },
      async synthesize(_request, [branch]) {
        if (branch === branches[1]) throw new Error('Sign in again.')
        return { findings: [{ branch: branches[0], claim: 'Supported finding', quote: christianQuote, sourceIndex: 0 }] }
      }
    }, new AbortController().signal, vi.fn())

    expect(discoverBranch).toHaveBeenCalledTimes(2)
    expect(result.findings).toHaveLength(1)
    expect(result.coverage).toEqual({
      covered: branches.slice(0, 1),
      uncovered: phase === 'synthesis' ? branches.slice(1, 2) : [],
      deferred: branches.slice(phase === 'synthesis' ? 2 : 1)
    })
    expect(result.gaps).toEqual(['Research stopped during Judaism. Sign in again.'])
  })

  it('rejects exact navigation cues while retaining short evidence in another language', async () => {
    const branch = 'Doctrine'
    const result = await runResearch(broad, {
      discover: vi.fn(),
      async plan() { return { branches: [branch], dimensions } },
      async discoverBranch() { return { urls: [shared] } },
      async capture(url) { return source(url, 'Skip to main content\nMenu.\n無常') },
      async synthesize() {
        return { findings: ['Skip to main content', 'Menu.', '無常'].map(quote => ({
          branch, quote, sourceIndex: 0, claim: 'Test claim'
        })) }
      }
    }, new AbortController().signal, vi.fn())
    expect(result.findings.map(({ quote }) => quote)).toEqual(['無常'])
  })

  it('continues after malformed branch synthesis and releases its uncited captures', async () => {
    const discoverBranch = vi.fn<NonNullable<ResearchDependencies['discoverBranch']>>()
      .mockResolvedValue({ urls: [shared] })
    const capture = vi.fn<ResearchDependencies['capture']>()
      .mockResolvedValueOnce(source(shared, 'An uncited capture.'))
      .mockResolvedValueOnce(source(shared, jewishQuote))
    const synthesize = vi.fn<ResearchDependencies['synthesize']>()
      .mockResolvedValueOnce({ findings: null })
      .mockResolvedValueOnce({
        findings: [{ branch: branches[1], claim: 'Jewish finding', quote: jewishQuote, sourceIndex: 0 }]
      })
    const result = await runResearch(broad, {
      discover: vi.fn(),
      async plan() { return { branches: branches.slice(0, 2), dimensions } },
      discoverBranch,
      capture,
      synthesize
    }, new AbortController().signal, vi.fn())

    expect(discoverBranch).toHaveBeenCalledTimes(2)
    expect(capture).toHaveBeenCalledTimes(2)
    expect(result.sources.map(({ text }) => text)).toEqual([jewishQuote])
    expect(result.coverage).toEqual({ covered: [branches[1]], uncovered: [branches[0]], deferred: [] })
    expect(result.gaps).toEqual(['Christianity: The branch synthesis returned no findings list.'])
  })

  it('aborts the whole preview when cancelled during a later branch', async () => {
    const controller = new AbortController()
    const discoverBranch = vi.fn<NonNullable<ResearchDependencies['discoverBranch']>>()
      .mockResolvedValue({ urls: [christian] })
    const synthesize = vi.fn<ResearchDependencies['synthesize']>()
      .mockResolvedValueOnce({ findings: [{ branch: branches[0], claim: 'Evidence', quote: christianQuote, sourceIndex: 0 }] })
      .mockImplementationOnce(async () => {
        controller.abort()
        return { findings: [] }
      })
    await expect(runResearch(broad, {
      discover: vi.fn(),
      async plan() { return { branches, dimensions } },
      discoverBranch,
      async capture(url) { return source(url, christianQuote) },
      synthesize
    }, controller.signal, vi.fn())).rejects.toMatchObject({ name: 'AbortError' })
    expect(discoverBranch).toHaveBeenCalledTimes(2)
  })

  it('keeps all broad calls and page attempts within their advertised caps', async () => {
    const plan = vi.fn<NonNullable<ResearchDependencies['plan']>>().mockResolvedValue({ branches, dimensions })
    const discoverBranch = vi.fn<NonNullable<ResearchDependencies['discoverBranch']>>()
      .mockImplementation(async (_request, branch) => ({
        urls: urls(...Array.from({ length: 4 }, (_, i) => `${encodeURIComponent(branch)}/${i}`))
      }))
    const capture = vi.fn<ResearchDependencies['capture']>().mockImplementation(async url => source(url, quote))
    const synthesize = vi.fn<ResearchDependencies['synthesize']>().mockImplementation(async (_request, [branch]) => ({
      findings: [{ branch, claim: 'A finding', quote, sourceIndex: 2 }]
    }))
    const result = await runResearch(broad, { discover: vi.fn(), plan, discoverBranch, capture, synthesize },
      new AbortController().signal, vi.fn())

    expect(plan.mock.calls.length + discoverBranch.mock.calls.length + synthesize.mock.calls.length).toBe(17)
    expect(capture).toHaveBeenCalledTimes(24)
    expect(result.sources).toHaveLength(8)
    expect(result.coverage).toEqual({ covered: branches, uncovered: [], deferred: [] })
  })
})
