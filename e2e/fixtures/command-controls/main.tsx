import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  CommandNotice,
  CommandPreview,
  CommandProgress
} from '../../../src/renderer/src/CommandControls'
import { useCommandRun } from '../../../src/renderer/src/useCommandRun'
import '../../../src/renderer/src/index.css'

function waitForFixtureResponse(eventName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    window.addEventListener(eventName, (event) => {
      const error = (event as CustomEvent<string | null>).detail
      if (error === null) resolve()
      else reject(new Error(error))
    }, { once: true })
  })
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

function FixtureCommand() {
  const [preview, setPreview] = useState(false)
  const [outcome, setOutcome] = useState<{ kind: 'result' | 'error'; message: string } | null>(null)
  const [runs, setRuns] = useState(0)
  const [pauseRequests, setPauseRequests] = useState(0)
  const { run, progress, pause } = useCommandRun()
  const closePreview = (): void => setPreview(false)
  const approve = (): void => {
    closePreview()
    void run({
      initial: { phase: 'Preparing fixture command…', done: 0, total: 1 },
      subscribe: (report) => {
        const update = (): void => report('fixture-run', {
          phase: 'Updating fixture note…', done: 0, total: 1
        })
        window.addEventListener('fixture-progress', update)
        return () => window.removeEventListener('fixture-progress', update)
      },
      execute: () => {
        setRuns((count) => count + 1)
        return waitForFixtureResponse('fixture-complete')
      },
      onComplete: () => setOutcome({ kind: 'result', message: 'Fixture note updated.' }),
      onError: (reason, pauseRequested) => setOutcome({
        kind: pauseRequested ? 'result' : 'error',
        message: errorMessage(reason)
      })
    })
  }

  const pauseRun = (): void => {
    void pause((runId) => {
      if (runId !== 'fixture-run') return Promise.reject(new Error('Unknown fixture run.'))
      setPauseRequests((count) => count + 1)
      return waitForFixtureResponse('fixture-pause-response')
    }, (reason) => setOutcome({ kind: 'error', message: errorMessage(reason) }))
  }

  return (
    <main>
      <button
        type="button"
        aria-disabled={Boolean(progress)}
        onClick={() => {
          if (!progress) setPreview(true)
        }}
      >
        Start fixture command
      </button>
      <p>Fixture runs: {runs}</p>
      <p>Fixture pause requests: {pauseRequests}</p>
      {preview && (
        <CommandPreview
          title="Review fixture command"
          description="Add one line to the fixture note."
          onCancel={closePreview}
          actions={
            <>
              <button type="button" className="modal-btn" onClick={closePreview}>Cancel</button>
              <button type="button" className="modal-btn modal-btn-primary" onClick={approve}>
                Run fixture command
              </button>
            </>
          }
        />
      )}
      {progress && (
        <CommandProgress
          label={progress.pausing ? 'Pausing fixture command…' : progress.phase}
          spinning
          action={progress.runId ? {
            label: 'Pause', disabled: progress.pausing || progress.settled, onClick: pauseRun
          } : undefined}
        />
      )}
      {outcome && (
        <CommandNotice kind={outcome.kind} onDismiss={() => setOutcome(null)}>
          {outcome.message}
        </CommandNotice>
      )}
    </main>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing fixture root')
createRoot(root).render(<FixtureCommand />)
