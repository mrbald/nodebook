import { useCallback, useEffect, useRef, useState } from 'react'

interface Progress {
  phase: string
  done: number
  total: number
  detail?: string
}

interface RunProgress extends Progress {
  runId?: string
  pausing?: boolean
  settled?: boolean
}

interface RunOptions<Result> {
  initial: Progress & { runId?: string }
  subscribe: (report: (runId: string, progress: Progress) => void) => () => void
  execute: () => Promise<Result>
  isCurrent?: () => boolean
  onComplete: (result: Result) => void
  onError: (reason: unknown, pauseRequested: boolean) => void
  afterRun?: () => Promise<void>
}

interface ActiveRun {
  runId?: string
  pausing: boolean
  settled: boolean
  isCurrent?: () => boolean
  unsubscribe?: () => void
}

/** Own one visible command until both execution and the result-list refresh finish. */
export function useCommandRun() {
  const active = useRef<ActiveRun | null>(null)
  const [progress, setProgress] = useState<RunProgress | null>(null)
  useEffect(() => () => {
    const previous = active.current
    active.current = null
    previous?.unsubscribe?.()
  }, [])

  const run = useCallback(async <Result,>(options: RunOptions<Result>) => {
    if (active.current || options.isCurrent?.() === false) return
    const claim: ActiveRun = {
      runId: options.initial.runId, pausing: false, settled: false, isCurrent: options.isCurrent
    }
    // Synchronous ownership also covers two approvals before the next render.
    active.current = claim
    setProgress(options.initial)
    const ownsView = (): boolean => active.current === claim && claim.isCurrent?.() !== false
    try {
      claim.unsubscribe = options.subscribe((runId, update) => {
        if (!ownsView() || claim.settled || (claim.runId && claim.runId !== runId)) return
        claim.runId = runId
        setProgress({ ...update, runId, pausing: claim.pausing })
      })
      const result = await options.execute()
      if (ownsView()) options.onComplete(result)
    } catch (reason) {
      if (ownsView()) options.onError(reason, claim.pausing)
    } finally {
      claim.settled = true
      if (active.current === claim) {
        try {
          claim.unsubscribe?.()
          claim.unsubscribe = undefined
          setProgress(last => last && { ...last, settled: true })
          if (ownsView()) await options.afterRun?.()
        } catch (reason) {
          if (ownsView()) options.onError(reason, false)
        } finally {
          if (active.current === claim) {
            active.current = null
            setProgress(null)
          }
        }
      }
    }
  }, [])

  const pause = useCallback(async (request: (id: string) => Promise<void>, onError: (reason: unknown) => void) => {
    const claim = active.current
    if (!claim?.runId || claim.pausing || claim.settled || claim.isCurrent?.() === false) return
    claim.pausing = true
    setProgress(last => last && { ...last, pausing: true })
    try {
      await request(claim.runId)
    } catch (reason) {
      if (active.current !== claim || claim.settled) return
      claim.pausing = false
      setProgress(last => last && { ...last, pausing: false })
      if (claim.isCurrent?.() !== false) onError(reason)
    }
  }, [])

  return { active, progress, run, pause }
}
