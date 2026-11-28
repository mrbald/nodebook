import { describePdfExtraction } from '@shared/pdfExtraction'
import type { DistillRunResult } from '@shared/types'

export function coveragePercent(share: number): string {
  const percent = Math.round(share * 1000) / 10
  if (share > 0 && percent === 0) return '<0.1%'
  if (share < 1 && percent === 100) return '>99.9%'
  return `${percent}%`
}

export function readingSteps(count: number): string {
  return `${count} step${count === 1 ? '' : 's'}`
}

export function readingCoverageText(reading: DistillRunResult['reading'] | undefined, figuresOnly = false): string {
  const share = reading?.achievedCoverage
  const failed = reading?.failedSteps
  const missing = reading?.missingTextPages
  return [
    figuresOnly ? 'There were no passages of authored text to distill.' :
      share == null ? 'Extracted text read is unknown.' :
        `The model read ${share === 1 ? 'all' : coveragePercent(share)} of the extracted text.`,
    failed == null ? 'Failed steps are unknown.' :
      `${readingSteps(failed)} failed${reading?.plannedSteps == null ? '' : ` out of ${reading.plannedSteps} planned`}.`,
    reading?.pdf ? describePdfExtraction(reading.pdf) :
    missing == null ? 'Missing page text is unknown.' :
      missing === 0 ? 'No missing page text recorded.' : `${missing} page${missing === 1 ? '' : 's'} without usable text.`
  ].join(' ')
}
