import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  RESEARCH_CANCELLED, RESEARCH_MAX_BRANCHES, RESEARCH_MAX_SOURCES_PER_BRANCH, RESEARCH_MAX_BROAD_CALLS, RESEARCH_MAX_SOURCES, RESEARCH_MODEL, RESEARCH_SCOPE_LIMIT, RESEARCH_TOPIC_LIMIT,
  type ResearchPreview, type ResearchRequest
} from '@shared/research'
import { comparisonQuestions, coverageSummary } from '@shared/researchNavigation'
import { CommandNotice, CommandPreview, CommandProgress } from './CommandControls'
import { useCommandRun } from './useCommandRun'

const BRANCH_MODES = [
  { value: 'choose', label: 'Use this path', detail: 'Follow the topic and scope you give.' },
  { value: 'decide', label: 'Help me decide', detail: 'Compare likely paths and identify where to focus.' },
  { value: 'all', label: 'Cover every path', detail: 'Search each branch separately and compare the passages you find.' }
] as const

function reasonText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

export function ResearchTopic({ vault, navigating, onClose, onSave }: {
  vault: string
  navigating: boolean
  onClose: () => void
  onSave: (id: string) => Promise<boolean>
}): React.JSX.Element | null {
  const [topic, setTopic] = useState('')
  const [scope, setScope] = useState('')
  const [followUpBranch, setFollowUpBranch] = useState<string | null>(null)
  const [branchMode, setBranchMode] = useState<ResearchRequest['branchMode']>('decide')
  const [preview, setPreview] = useState<ResearchPreview | null>(null)
  const [branchFilter, setBranchFilter] = useState('')
  const [questionFilter, setQuestionFilter] = useState('')
  const [nextBranch, setNextBranch] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { progress, run, pause } = useCommandRun()
  const formId = useId()
  const pendingId = useRef<string | null>(null)
  const savingRef = useRef(false)

  useEffect(() => () => {
    const id = pendingId.current
    pendingId.current = null
    if (id) {
      void window.nodebook.researchCancel(id).catch(() => {})
      void window.nodebook.researchDiscard(id).catch(() => {})
    }
  }, [])

  const start = (): void => {
    if (!topic.trim() || pendingId.current) return
    const id = crypto.randomUUID()
    pendingId.current = id
    setNotice(null)
    setError(null)
    setBranchFilter('')
    setQuestionFilter('')
    setNextBranch('')
    void run({
      initial: { phase: branchMode === 'all' ? 'planning' : 'discovering', done: 0, total: 0, runId: id },
      subscribe: report => window.nodebook.onResearchProgress((runId, update) =>
        report(runId, { ...update, detail: update.branch })),
      execute: () => window.nodebook.researchRun(id, { topic: topic.trim(), branchMode, scope: scope.trim(),
        ...(followUpBranch?.trim() && { branch: followUpBranch.trim() }) }, vault),
      isCurrent: () => pendingId.current === id,
      onComplete: setPreview,
      onError: (reason, cancelRequested) => {
        pendingId.current = null
        const message = reasonText(reason)
        if (cancelRequested && message.endsWith(RESEARCH_CANCELLED)) setNotice('Research cancelled.')
        else setError(message)
      }
    })
  }

  const save = async (followUp?: string): Promise<void> => {
    if (!preview || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      if (await onSave(preview.id)) {
        pendingId.current = null
        if (followUp) {
          setPreview(null)
          setFollowUpBranch(followUp)
          setBranchMode('choose')
          setNotice('Previous research saved. Review the scope before starting another run.')
        } else onClose()
      }
    } catch (reason) {
      setError(reasonText(reason))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  if (progress) {
    return <>
      <CommandProgress
        spinning={!progress.pausing}
        label={progress.pausing ? 'Cancelling research…' : ({
          planning: 'Planning research…',
          discovering: 'Discovering candidate sources…',
          capturing: 'Reading source pages…',
          synthesizing: 'Checking passages against source pages…'
        } as Record<string, string>)[progress.phase] ?? 'Preparing findings…'}
        plan={[topic, progress.detail, progress.phase === 'capturing' && progress.total > 0
          ? `${progress.done} of ${progress.total} candidate pages processed` : null].filter(Boolean).join(' · ')}
        action={{
          label: 'Cancel research',
          onClick: () => void pause(window.nodebook.researchCancel, (reason) => setError(reasonText(reason))),
          disabled: progress.pausing || progress.settled
        }}
      />
      {error && <CommandNotice kind="error" onDismiss={() => setError(null)}>{error}</CommandNotice>}
    </>
  }
  if (saving) return <CommandProgress spinning label="Saving research notes…" />
  if (navigating) return null

  const coverage = preview?.coverage
  const broad = Boolean(coverage && branchMode === 'all')
  const remaining = coverage ? [...coverage.uncovered, ...coverage.deferred] : []
  const partial = Boolean(coverage && remaining.length)
  const questions = preview && broad ? comparisonQuestions(preview.findings) : []
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
  const cited = new Set(preview?.findings.map(finding => finding.sourceIndex))
  const unused = (preview?.sources ?? []).filter((_, index) => !cited.has(index))
  const sourceLink = (source: ResearchPreview['sources'][number]) => (
    <a href={source.url} title={source.url} onClick={(event) => {
      event.preventDefault()
      void window.nodebook.openExternal(source.url).catch((reason) => setError(reasonText(reason)))
    }}>{source.title || source.url}</a>
  )
  const visible = (preview?.findings ?? []).map((finding, index) => ({ finding, index }))
    .filter(({ finding }) => (!branchFilter || finding.branch === branchFilter) &&
      (!questionFilter || finding.aspect === questionFilter))
    .sort((a, b) => Number(b.index === preview?.startHere) - Number(a.index === preview?.startHere))
  return createPortal(preview ? (
    <CommandPreview
      key="findings"
      className="research-dialog research-results"
      title={preview.topic}
      description={[`${count(preview.findings.length, 'finding')} from ${count(preview.sources.length, 'captured source')}.`,
        coverage && coverageSummary(coverage)].filter(Boolean).join(' ')}
      onCancel={onClose}
      actions={<>
        <button className="modal-btn" type="button" onClick={onClose}>Discard preview</button>
        <button className="modal-btn modal-btn-primary" type="button"
          onClick={() => void save()}>{partial ? 'Save partial research' : 'Save notes'}</button>
      </>}
    >
      <div className="research-results-body">
        {error && <CommandNotice kind="error" onDismiss={() => setError(null)}>{error}</CommandNotice>}
        {partial && coverage && <section className="research-coverage" aria-label="Partial research">
          <h3>Partial research</h3>
          {!!coverage.uncovered.length && <p><strong>No cited finding:</strong> {coverage.uncovered.join(' · ')}</p>}
          {!!coverage.deferred.length && <p><strong>Still to explore:</strong> {coverage.deferred.join(' · ')}</p>}
        </section>}
        {remaining.length > 0 && <div className="research-filters">
          <label>Research next
            <select value={nextBranch} onChange={e => setNextBranch(e.target.value)}>
              <option value="">Choose a branch…</option>
              {remaining.map(branch => <option key={branch}>{branch}</option>)}
            </select>
          </label>
          <button className="modal-btn" type="button" disabled={!nextBranch}
            onClick={() => void save(nextBranch)}>Save and explore branch</button>
        </div>}
        {broad && coverage && coverage.covered.length > 1 && <div className="research-filters">
          <label>Filter by branch
            <select value={branchFilter} onChange={e => setBranchFilter(e.target.value)}>
              <option value="">All branches</option>
              {coverage.covered.map(branch => <option key={branch}>{branch}</option>)}
            </select>
          </label>
          {!!questions.length && <label>Compare by question
            <select value={questionFilter} onChange={e => { setQuestionFilter(e.target.value); setBranchFilter('') }}>
              <option value="">All questions</option>
              {questions.map(q => <option key={q}>{q}</option>)}
            </select>
          </label>}
        </div>}
        <h3>Verified passages</h3>
        {visible.length ? (
          <ul className="research-findings">
            {visible.map(({ finding, index }) => {
              const source = preview.sources[finding.sourceIndex]
              return <li key={index}>
                <strong>{index === preview.startHere ? 'Start here · ' : ''}{finding.branch}</strong>
                <p>{finding.claim}</p>
                <blockquote>{finding.quote}</blockquote>
                {source && sourceLink(source)}
              </li>
            })}
          </ul>
        ) : <p>No verified passages match this selection.</p>}
        {unused.length > 0 && <>
          <h3>Saved without a cited passage</h3>
          <ul className="research-unused">
            {unused.map((source, index) => <li key={index}>{sourceLink(source)}</li>)}
          </ul>
        </>}
        {preview.gaps.length > 0 && <>
          <h3>Open questions and limits</h3>
          <ul>{preview.gaps.map((gap, index) => <li key={index}>{gap}</li>)}</ul>
        </>}
      </div>
    </CommandPreview>
  ) : (
    <CommandPreview
      key="request"
      className="research-dialog"
      title="Research a topic"
      description="Discover public web sources, then check passages against the source pages."
      onCancel={onClose}
      actions={<>
        <button className="modal-btn" type="button" onClick={onClose}>Cancel</button>
        <button className="modal-btn modal-btn-primary" type="submit" form={formId}
          disabled={!topic.trim()}>Start research</button>
      </>}
    >
      {notice && <CommandNotice onDismiss={() => setNotice(null)}>{notice}</CommandNotice>}
      {error && <CommandNotice kind="error" onDismiss={() => setError(null)}>{error}</CommandNotice>}
      <form className="research-request" id={formId} onSubmit={(event) => {
        event.preventDefault()
        start()
      }}>
        <label>
          Topic
          <input className="modal-input" value={topic} maxLength={RESEARCH_TOPIC_LIMIT} required
            onChange={(event) => setTopic(event.target.value)} />
        </label>
        <label>
          Scope (optional)
          <input className="modal-input" value={scope} maxLength={RESEARCH_SCOPE_LIMIT}
            onChange={(event) => setScope(event.target.value)} />
        </label>
        {followUpBranch !== null && <label>
          Follow-up branch
          <input className="modal-input" value={followUpBranch} maxLength={160}
            onChange={(event) => setFollowUpBranch(event.target.value)} />
        </label>}
        <fieldset>
          <legend>Research paths</legend>
          {BRANCH_MODES.map(({ value, label, detail }) => (
            <label key={value} className="research-branch">
              <input name="research-branch" type="radio" checked={branchMode === value}
                onChange={() => setBranchMode(value)} />
              <span>{label}<small>{detail}</small></span>
            </label>
          ))}
        </fieldset>
        <div className="research-disclosure">
          <p>Codex CLI sends your topic, scope and retrieved public passages to OpenAI ({RESEARCH_MODEL}).
            No vault content is sent.</p>
          {branchMode === 'all'
            ? <p>Up to {RESEARCH_MAX_BRANCHES} branches, {RESEARCH_MAX_SOURCES_PER_BRANCH} public pages per branch and {RESEARCH_MAX_BROAD_CALLS} Codex calls. Remaining branches appear in the preview.</p>
            : <p>Up to two Codex calls (web search and reading) and {RESEARCH_MAX_SOURCES} public source pages per run.</p>}
          <p>Review the findings before saving to <code>{vault}/Research/</code>.</p>
        </div>
      </form>
    </CommandPreview>
  ), document.body)
}
