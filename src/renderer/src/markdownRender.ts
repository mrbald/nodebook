import { parseFigurePath } from '@shared/figures'
import { figureUrl } from '@shared/figureUrl'
import { propertiesEnd } from '@shared/markdown/headings'
import { wikilinkAlias, wikilinkHeading, wikilinkTarget } from '@shared/markdown/wikilink'
import MarkdownIt from 'markdown-it'
// markdown-it 15 exports the instance as a TYPE named like the default export
// (a callable), so the type is imported under its own name.
import type { MarkdownIt as MarkdownItInstance, StateInline, Token } from 'markdown-it'
import { shownBlocks } from '@shared/markdown/codeBlocks'
import { noteParser } from '@shared/markdown/noteParser'
import { listBlockText, readNoteList, type NoteList } from '@shared/noteList'
import { mapBlock, readNoteMap } from '@shared/noteMap'
import type { NoteQuery } from '@shared/properties'
import type { Citation } from '@shared/types'
import { listHtml, listQuery, type ListAnswer } from './noteList'
import { mapLineHtml } from './noteMap'

interface AnswerContext {
  passages: Map<string, Citation>
  cited: Set<string>
}

function wikilink(md: MarkdownItInstance): void {
  md.inline.ruler.before('link', 'wikilink', (state: StateInline, silent: boolean) => {
    const src = state.src
    const start = state.pos
    if (src.charCodeAt(start) !== 0x5b || src.charCodeAt(start + 1) !== 0x5b) return false
    const end = src.indexOf(']]', start + 2)
    if (end < 0) return false
    const inner = src.slice(start + 2, end)
    if (!inner || inner.includes('[')) return false
    if (!silent) {
      const answer = (state.env as { answer?: AnswerContext } | undefined)?.answer
      const target = answer ? inner.trim() : wikilinkTarget(inner)
      const display = wikilinkAlias(inner) ?? (wikilinkTarget(inner) || wikilinkHeading(inner) || inner)
      const citation = answer?.passages.get(target)
      if (!answer || citation) {
        const open = state.push('link_open', 'a', 1)
        open.attrSet('class', citation ? 'wikilink ask-citation' : 'wikilink')
        open.attrSet('data-target', target)
        // The whole link, heading included, for a reader who follows it.
        if (!answer) open.attrSet('data-link', inner.trim())
        if (citation) {
          open.attrSet('href', '#')
          answer?.cited.add(target)
        }
      }
      const txt = state.push('text', '', 0)
      txt.content = citation?.title ?? display
      if (!answer || citation) state.push('link_close', 'a', -1)
    }
    state.pos = end + 2
    return true
  })
}

// `html: false` blocks raw-HTML injection, so the rendered string is safe to
// drop into the DOM. CodeMirror shows notes on screen and uses this only for
// their tables. The whole note is rendered here for Print / Export-PDF, where CM
// can't help (it virtualizes off-screen lines and would print only what's visible).
const md = new MarkdownIt({ html: false, linkify: true, breaks: false })
md.use(wikilink)

/** The lines where the editor shows a box: a task with its text beside the mark. */
function taskLines(text: string): Set<number> {
  const found = new Set<number>()
  let at = 0
  let line = 0
  noteParser.parse(text).iterate({
    enter: ({ name, node, from }) => {
      if (name !== 'Task') return
      for (; at < from; at++) if (text[at] === '\n') line++
      if (!text.slice(node.parent!.from, from).includes('\n')) found.add(line)
    }
  })
  return found
}

// `- [ ] text` gets a box that shows its state and cannot be changed. This runs
// before links are read, because `[x]` is a box even where the note defines a
// link named x.
md.core.ruler.before('inline', 'task-boxes', (state) => {
  const { tokens } = state
  let tasks: Set<number> | undefined
  for (let i = 2; i < tokens.length; i++) {
    if (tokens[i].type !== 'inline' || tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue
    const mark = /^\[([ xX])\](?:[ \t]+|$)/.exec(tokens[i].content)
    if (!mark || !(tasks ??= taskLines(state.src)).has(tokens[i - 1].map![0])) continue
    tokens[i].content = tokens[i].content.slice(mark[0].length)
    tokens[i - 2].attrJoin('class', 'task-item')
    const box = new state.Token('task_box', 'input', 0)
    box.attrSet('type', 'checkbox')
    box.attrSet('disabled', '')
    if (mark[1] !== ' ') box.attrSet('checked', '')
    tokens[i].children = [box]
  }
})

// A linked picture opens the local figure viewer. Suppress the enclosing
// hyperlink as well as its keyboard target when rendering that picture alone.
md.core.ruler.after('inline', 'managed-figure-links', (state) => {
  if (!state.env?.figureScope) return
  for (const block of state.tokens) {
    const children = block.children ?? []
    for (let i = 1; i + 1 < children.length; i++) {
      const image = children[i]
      if (image.type !== 'image' || children[i - 1].type !== 'link_open' || children[i + 1].type !== 'link_close') continue
      if (parseFigurePath(String(image.attrGet('src') ?? ''))) {
        children[i - 1].hidden = true
        children[i + 1].hidden = true
      }
    }
  }
})

md.renderer.rules.link_open = (tokens, index, options, env, self) => {
  const token = tokens[index]
  const href = token.attrGet('href')
  if (env?.staged && href && !/^https?:\/\//i.test(String(href)) && token.attrs) {
    token.attrs = token.attrs.filter(([name]) => name !== 'href')
  }
  return self.renderToken(tokens, index, options)
}

const renderImage = md.renderer.rules.image!
md.renderer.rules.image = (tokens, index, options, env, self) => {
  const token = tokens[index]
  const scope = env?.figureScope as { path: string; runId?: string; print?: boolean } | undefined
  const src = String(token.attrGet('src') ?? '')
  // Author Markdown uses relative links. Only the current reader supplies
  // the scoped application URL used to display them.
  if (/^nodebook-figure:/i.test(src)) return md.utils.escapeHtml(token.content)
  const figure = parseFigurePath(src)
  if (scope && figure) {
    token.attrSet('src', figureUrl(scope.path, figure.id, scope.runId))
    if (!scope.print) {
      const counts = env?.figureCounts as Map<string, number>
      const occurrence = counts.get(figure.id) ?? 0
      counts.set(figure.id, occurrence + 1)
      token.attrSet('data-figure-id', figure.id)
      token.attrSet('data-occurrence', String(occurrence))
      token.attrSet('role', 'button')
      token.attrSet('tabindex', '0')
      token.attrSet('loading', 'lazy')
    }
  }
  return renderImage(tokens, index, options, env, self)
}

const renderFence = md.renderer.rules.fence!
md.renderer.rules.fence = (tokens, index, options, env, self) =>
  (env?.blocks as Map<number, string> | undefined)?.get(tokens[index].map?.[0] ?? -1) ??
    renderFence(tokens, index, options, env, self)

interface FigureScope {
  path: string
  runId?: string
  print?: boolean
}

const scopeEnv = (figureScope?: FigureScope): Record<string, unknown> => ({
  figureScope,
  staged: !!figureScope?.runId && !figureScope.print,
  figureCounts: new Map<string, number>()
})

export function renderMarkdown(content: string, figureScope?: FigureScope): string {
  return md.render(content, scopeEnv(figureScope))
}

/** The whole note at `path` for paper, without the properties at its top and with
 *  the notes that each of its `list` blocks finds now, and a line for each map.
 *  `ask` gets each question once. */
export async function renderForPrint(
  content: string, path: string, ask: (query: NoteQuery) => Promise<ListAnswer>
): Promise<string> {
  const env = scopeEnv({ path, print: true })
  const text = content.replace(/\r\n?/g, '\n')
  const start = propertiesEnd(text.split('\n'))
  // By the line each starts on, so paper has a list or a map exactly where the screen has one.
  const blocks = new Map<number, string>()
  const lists = new Map<number, NoteList & { answer?: Promise<ListAnswer> }>()
  const { nodes, read } = shownBlocks(text)
  for (const node of nodes) {
    const line = text.slice(start, node.from).split('\n').length - 1
    const list = listBlockText(node, read)
    const map = mapBlock(node, read)
    if (list) lists.set(line, readNoteList(list.text))
    if (map) blocks.set(line, mapLineHtml(readNoteMap(map.text)))
  }
  const asked = new Map<string, Promise<ListAnswer>>()
  for (const [line, list] of lists) {
    const query = listQuery(list, path)
    const key = JSON.stringify(query)
    if (query && !asked.has(key)) asked.set(key, ask(query))
    lists.set(line, { ...list, answer: asked.get(key) })
  }
  for (const [line, { answer, ...list }] of lists) blocks.set(line, listHtml(list, (await answer) ?? 'failed'))
  return md.render(text.slice(start), { ...env, blocks })
}

/** How many lines the table at the start of a text covers, or 0 without one. */
export function tableLines(content: string): number {
  const tokens: Token[] = []
  md.block.parse(content, md, {}, tokens)
  return tokens[0]?.type === 'table_open' ? tokens[0].map![1] : 0
}

export function renderAskMarkdown(content: string, citations: Citation[]): {
  html: string
  cited: Set<string>
} {
  const answer: AnswerContext = {
    passages: new Map(citations.map((c) => [c.id, c])),
    cited: new Set()
  }
  const html = md.render(content, { answer })
  return { html, cited: answer.cited }
}
