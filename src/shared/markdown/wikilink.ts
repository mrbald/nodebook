import type { MarkdownConfig } from '@lezer/markdown'

const OPEN = 91 // '['
const CLOSE = 93 // ']'

/**
 * Teaches the markdown parser about `[[Target]]` so wikilinks become real
 * syntax-tree nodes (`Wikilink`). Shared between the editor (live-preview
 * decorations) and the main-process harvest module (link extraction) so both
 * see the document the same way. Runs before the standard `Link` parser so a
 * lone `[` still parses as a normal link.
 */
export const WikilinkExtension: MarkdownConfig = {
  defineNodes: [{ name: 'Wikilink' }],
  parseInline: [
    {
      name: 'Wikilink',
      before: 'Link',
      parse(cx, next, pos) {
        if (next !== OPEN || cx.char(pos + 1) !== OPEN) return -1
        for (let p = pos + 2; p < cx.end - 1; p++) {
          const c = cx.char(p)
          if (c === OPEN) return -1 // bail on a nested '['
          if (c === CLOSE && cx.char(p + 1) === CLOSE) {
            if (p === pos + 2) return -1 // reject empty [[]]
            return cx.addElement(cx.elt('Wikilink', pos, p + 2))
          }
        }
        return -1
      }
    }
  ]
}

/** Where the shown text of a link starts. In a table the bar needs a backslash. */
const BAR = /\\?\|/

/** The text a link shows instead of its target, if it has one. */
export function wikilinkAlias(inner: string): string | undefined {
  const at = inner.search(BAR)
  return at < 0 ? undefined : inner.slice(inner.indexOf('|', at) + 1).trim() || undefined
}

/** The note a link names: `Target|Alias` and `Target#Heading` both give `Target`. */
export function wikilinkTarget(inner: string): string {
  return inner.split(BAR)[0].split('#')[0].trim()
}

/** The heading a link names: `Target#Heading|Alias` and `#Heading` both give `Heading`. */
export function wikilinkHeading(inner: string): string | undefined {
  const target = inner.split(BAR)[0]
  const at = target.indexOf('#')
  return at < 0 ? undefined : target.slice(at + 1).trim() || undefined
}
