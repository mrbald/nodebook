import type { MarkdownFile, VaultListing } from '@shared/types'

/** Compare names as macOS and Windows do. */
const fold = (path: string): string => path.normalize('NFC').toLowerCase()

/**
 * The page for `day`: its file if there is one, and the folder it belongs in,
 * as the vault spells it. Null when the setting is not a folder that notes in
 * this vault can be in.
 */
export function journalPage(
  { files, dirs }: VaultListing, setting: string, day: string
): { file?: MarkdownFile; dir: string } | null {
  const parts = setting.split(/[/\\]/).map((part) => part.trim()).filter(Boolean)
  // Folders that start with a dot are hidden, and `..` leaves the vault.
  if (!parts.length || parts.some((part) => part.startsWith('.'))) return null
  const folder = parts.join('/')
  const page = fold(`${folder}/${day}.md`)
  return {
    file: files.find((file) => fold(file.rel) === page),
    dir: dirs.find((dir) => fold(dir) === fold(folder)) ?? folder
  }
}
