import type { AppCommand } from '@shared/commands'
import type { NoteAlias } from '@shared/markdown/resolveTarget'
import type { MarkdownFile } from '@shared/types'
import { compareNoteNames } from './compareNoteNames'

export type QuickRow =
  | { kind: 'note'; file: MarkdownFile; alias?: string }
  | { kind: 'command'; command: AppCommand }
  | { kind: 'search'; text: string }

export interface QuickSources {
  files: MarkdownFile[]
  aliases: readonly NoteAlias[]
  /** Notes opened, latest first. */
  recent: MarkdownFile[]
  /** Commands that apply now. */
  commands: readonly AppCommand[]
}

const MAX_NOTES = 20
const MAX_RECENT = 8

/** Compare without case or accents. macOS may also store accents as separate characters. */
const fold = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** 0 is the whole name, 1 its start, 2 the start of a word, 3 anywhere. */
function rank(name: string, query: string): number {
  const folded = fold(name)
  if (folded === query) return 0
  if (folded.startsWith(query)) return 1
  if (` ${folded.replace(/[^\p{L}\p{N}]+/gu, ' ')}`.includes(` ${query}`)) return 2
  return folded.includes(query) ? 3 : Infinity
}

/** The rows of the ⌘K box: notes, then commands, then the text search. */
export function quickRows(input: string, { files, aliases, recent, commands }: QuickSources): QuickRow[] {
  const text = input.trim()
  if (!text) return recent.slice(0, MAX_RECENT).map((file) => ({ kind: 'note', file }))
  const query = fold(text)
  const words = query.split(/\s+/)
  const hasWords = (name: string): boolean => words.every((word) => name.includes(word))

  const aliasesByPath = new Map<string, string[]>()
  for (const { alias, path } of aliases) {
    const list = aliasesByPath.get(path)
    if (list) list.push(alias)
    else aliasesByPath.set(path, [alias])
  }
  const notes = files.flatMap((file) => {
    let score = rank(file.name, query)
    let alias: string | undefined
    const others = aliasesByPath.get(file.path) ?? []
    for (const other of others) {
      // At the same rank, a title comes before an alias.
      const aliasScore = rank(other, query) + 0.5
      if (aliasScore < score) [score, alias] = [aliasScore, other]
    }
    // Then a match in the folder, or words spread over folder, title and aliases.
    if (score === Infinity && hasWords(fold([file.rel.replace(/\.md$/i, ''), ...others].join('\n')))) score = 4
    return score === Infinity ? [] : [{ file, alias, score }]
  })
  notes.sort((a, b) => a.score - b.score ||
    compareNoteNames(a.file.name, b.file.name) || compareNoteNames(a.file.rel, b.file.rel))

  return [
    ...notes.slice(0, MAX_NOTES).map(({ file, alias }): QuickRow => ({ kind: 'note', file, alias })),
    ...commands.filter(({ label }) => hasWords(fold(label)))
      .map((command): QuickRow => ({ kind: 'command', command })),
    { kind: 'search', text }
  ]
}
