import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AskResult, Citation } from '@shared/types'
import { renamedPath } from '../noteHistory'

interface Conversation {
  /** What is typed in the question box. */
  question: string
  asked: string | null
  answer: string
  citations: Citation[]
  busy: boolean
  error: string | null
}
const EMPTY: Conversation = { question: '', asked: null, answer: '', citations: [], busy: false, error: null }

/** A citation's title is its path in the vault, without `.md`. */
const renameCitations = (citations: Citation[], [from, to]: [string, string]): Citation[] =>
  citations.map((citation) => {
    const path = renamedPath(citation.path, from, to)
    const root = citation.path.length - `${citation.title}.md`.length
    return { ...citation, path, title: path.slice(root).replace(/\.md$/i, '') }
  })

/**
 * The last question and answer in Ask. It outlives the panel, so a reader can follow
 * a citation and come back, and an answer still on its way arrives meanwhile. Another
 * vault starts empty.
 */
export function useAsk(
  ask: (question: string, onToken: (t: string) => void, signal: AbortSignal) => Promise<AskResult>,
  vault: string | null,
  /** A new question replaces the last answer. */
  onNewQuestion: () => void
) {
  const [conversation, setConversation] = useState(EMPTY)
  const request = useRef<AbortController | null>(null)
  /** Notes and folders renamed while an answer is on its way, as [from, to]. */
  const renames = useRef<[string, string][]>([])
  /** How far the answer is scrolled. */
  const scrollTop = useRef(0)

  const cancel = useCallback((): void => {
    request.current?.abort()
    request.current = null
  }, [])
  useEffect(() => () => {
    cancel()
    scrollTop.current = 0
    setConversation(EMPTY)
  }, [vault, cancel])

  const setQuestion = useCallback((question: string): void => setConversation((c) => ({ ...c, question })), [])

  const submit = useCallback(async (question: string): Promise<void> => {
    const asked = question.trim()
    if (!asked || request.current) return
    const controller = new AbortController()
    request.current = controller
    /** Changes nothing once the request is stopped. */
    const update = (change: (c: Conversation) => Partial<Conversation>): void => {
      if (request.current === controller) setConversation((c) => ({ ...c, ...change(c) }))
    }
    scrollTop.current = 0
    renames.current = []
    onNewQuestion()
    update(() => ({ asked, answer: '', citations: [], busy: true, error: null }))
    try {
      const { answer, citations } = await ask(asked, (t) => update((c) => ({ answer: c.answer + t })), controller.signal)
      // It names the notes as they were when they were read.
      update(() => ({ answer, citations: renames.current.reduce(renameCitations, citations), busy: false }))
    } catch (e) {
      update(() => ({ error: e instanceof Error ? e.message : 'Ask failed.', busy: false }))
    } finally {
      if (request.current === controller) request.current = null
    }
  }, [ask, onNewQuestion])

  /** Drop an unfinished answer, whose citations are not known yet. */
  const stop = useCallback((): void => {
    if (!request.current) return
    cancel()
    setConversation(({ question }) => ({ ...EMPTY, question }))
  }, [cancel])

  /** Keep citations on a renamed note or folder. */
  const followRename = useCallback((from: string, to: string): void => {
    renames.current.push([from, to])
    setConversation((c) => ({ ...c, citations: renameCitations(c.citations, [from, to]) }))
  }, [])

  return useMemo(() => ({ ...conversation, scrollTop, setQuestion, submit, stop, followRename }),
    [conversation, setQuestion, submit, stop, followRename])
}

export type AskState = ReturnType<typeof useAsk>
