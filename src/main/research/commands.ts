import {
  RESEARCH_CANCELLED, RESEARCH_SCOPE_LIMIT, RESEARCH_TOPIC_LIMIT, type ResearchPreview, type ResearchProgress, type ResearchRequest
} from '../../shared/research'
import { checkVaultRoot } from '../paths'
import { publishResearch } from './publish'
import { runResearch, type ResearchDependencies } from './run'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

function readRequest(input: ResearchRequest): ResearchRequest {
  if (!input || typeof input.topic !== 'string' || !input.topic.trim() || input.topic.length > RESEARCH_TOPIC_LIMIT ||
      typeof input.scope !== 'string' || input.scope.length > RESEARCH_SCOPE_LIMIT ||
      (input.branch !== undefined && (typeof input.branch !== 'string' || input.branch.length > 160)) ||
      !['choose', 'decide', 'all'].includes(input.branchMode)) {
    throw new Error('Enter a topic and choose how to research its paths.')
  }
  const branch = input.branch?.trim()
  return { topic: input.topic.trim(), branchMode: input.branchMode, scope: input.scope.trim(), ...(branch && { branch }) }
}

/** Captures live in memory until the reader saves or dismisses the preview. */
export class ResearchCommands {
  private readonly identity: string
  private closed = false
  private active?: { id: string; controller: AbortController }
  private preview?: { id: string; request: ResearchRequest; result: Awaited<ReturnType<typeof runResearch>> }
  private saved?: { id: string; path: string }

  constructor(private readonly root: string, private readonly dependencies: ResearchDependencies) {
    this.identity = checkVaultRoot(root)
  }

  get hasWork(): boolean { return Boolean(this.active || this.preview) }

  private checkOpen(): void {
    if (this.closed) throw new Error('The research vault closed. Open it again.')
    checkVaultRoot(this.root, this.identity)
  }

  async run(id: string, input: ResearchRequest, progress: (p: ResearchProgress) => void): Promise<ResearchPreview> {
    this.checkOpen()
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Invalid research request ID.')
    if (this.saved?.id === id) throw new Error('These research notes have already been saved.')
    if (this.active || this.preview) throw new Error('Finish or dismiss the current research first.')
    const request = readRequest(input)
    const controller = new AbortController()
    this.active = { id, controller }
    try {
      const result = await runResearch(request, this.dependencies, controller.signal, progress)
      controller.signal.throwIfAborted()
      this.checkOpen()
      this.preview = { id, request, result }
      return { id, topic: request.topic, sources: result.sources.map(({ title, url }) => ({ title, url })),
        findings: result.findings, gaps: result.gaps, startHere: result.startHere, coverage: result.coverage }
    } catch (reason) {
      if (controller.signal.aborted && reason instanceof Error && reason.name === 'AbortError') {
        throw new Error(RESEARCH_CANCELLED, { cause: reason })
      }
      throw reason
    } finally {
      this.active = undefined
    }
  }

  cancel(id: string): void {
    if (this.active?.id === id) this.active?.controller.abort()
  }

  discard(id: string): void {
    this.cancel(id)
    if (this.preview?.id === id) this.preview = undefined
  }

  save(id: string): string {
    this.checkOpen()
    if (this.saved?.id === id) return this.saved.path
    if (!this.preview || this.preview.id !== id) throw new Error('Open the research preview before saving.')
    const { request, result } = this.preview
    const path = publishResearch(this.root, this.identity, id, request, result)
    this.saved = { id, path }
    this.preview = undefined
    return path
  }

  close(): void {
    this.closed = true
    this.active?.controller.abort()
    this.preview = undefined
    this.saved = undefined
  }
}
