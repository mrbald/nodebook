import type { ResearchCoverage, ResearchFinding } from './research'

/** A comparison needs evidence from two distinct branches about the same question. */
export function comparisonQuestions(findings: ResearchFinding[]): string[] {
  const branches = new Map<string, Set<string>>()
  for (const { aspect, branch } of findings) {
    if (!aspect) continue
    const seen = branches.get(aspect) ?? new Set()
    seen.add(branch)
    branches.set(aspect, seen)
  }
  return [...branches].filter(([, seen]) => seen.size > 1).map(([question]) => question)
}

export function coverageSummary({ covered, uncovered, deferred }: ResearchCoverage): string {
  const count = covered.length + uncovered.length + deferred.length
  return `Evidence for ${covered.length} of ${count} planned ${count === 1 ? 'branch' : 'branches'}.`
}
