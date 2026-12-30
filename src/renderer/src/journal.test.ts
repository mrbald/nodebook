import { describe, expect, it } from 'vitest'
import { localDay } from '@shared/day'
import { journalPage } from './journal'

const file = (rel: string) => ({ path: `/v/${rel}`, name: rel.split('/').at(-1)!.replace(/\.md$/, ''), rel })
const DAY = '2026-12-30'

describe('the page for today', () => {
  it('uses the local date', () => {
    expect(localDay(new Date(2026, 11, 30, 0, 1))).toBe(DAY)
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })

  it('finds the page in its folder, in any capitals', () => {
    const page = file(`journal/${DAY}.md`)
    const listing = { files: [file(`${DAY}.md`), file(`x/Journal/${DAY}.md`), page], dirs: ['journal', 'x'] }
    expect(journalPage(listing, 'Journal', DAY)).toEqual({ file: page, dir: 'journal' })
    expect(journalPage(listing, 'Journal', '2026-12-31')).toEqual({ file: undefined, dir: 'journal' })
  })

  it('keeps to the exact folder where a disk has both spellings', () => {
    const listing = { files: [file(`journal/${DAY}.md`)], dirs: ['journal', 'Journal'] }
    expect(journalPage(listing, 'Journal', DAY)).toEqual({ file: undefined, dir: 'Journal' })
  })

  it('takes a folder in a folder, and refuses one that notes cannot be in', () => {
    const empty = { files: [], dirs: [] }
    expect(journalPage(empty, '/Notes/Daily/', DAY)?.dir).toBe('Notes/Daily')
    for (const folder of ['', ' ', '/', '..', 'a/../..', '.hidden/x']) expect(journalPage(empty, folder, DAY)).toBeNull()
  })
})
