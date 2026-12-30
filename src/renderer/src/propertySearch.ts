import { writtenValue, type NoteQueryRow, type PropertyCondition } from '@shared/properties'
import type { SearchHit } from '@shared/types'
import { compareNoteNames } from './compareNoteNames'

/** Notes found by a property as search results, each showing the values that matched. */
export function propertyHits({ property }: PropertyCondition, rows: NoteQueryRow[]): SearchHit[] {
  return rows
    .map(({ path, title, matches }) => ({
      path,
      title,
      snippet: `${property}:: <mark>${matches[0].map(writtenValue).join(', ')}</mark>`
    }))
    .sort((a, b) => compareNoteNames(a.title, b.title) || compareNoteNames(a.path, b.path))
}
