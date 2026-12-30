const numericCollator = new Intl.Collator(undefined, { numeric: true })

export function compareNoteNames(a: string, b: string): number {
  return numericCollator.compare(a, b) || a.localeCompare(b)
}
