/** A calendar day as `2026-12-30`. Only the reader's own clock says which day it is. */
export function localDay(at: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${String(at.getFullYear()).padStart(4, '0')}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
}
