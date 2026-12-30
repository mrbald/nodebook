import { createHash } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { request } from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import { createRequire } from 'node:module'
import { BlockList, isIP } from 'node:net'
import { checkServerIdentity } from 'node:tls'
import { MIMEType } from 'node:util'
import { decodeImportText } from '../distill/textEncoding'

// Domino's bundled declaration names the unscoped package.
const { createDocument } = createRequire(import.meta.url)('@mixmark-io/domino') as {
  createDocument(html: string): Document
}

export interface CapturedSource {
  url: string
  requestedUrl: string
  title: string
  text: string
  raw: Buffer
  mime: string
  encoding: string
  contentType: string
  capturedAt: string
  sha256: string
}

export interface SavedResponse {
  url: string
  requestedUrl: string
  raw: Buffer
  contentType: string
  capturedAt: string
}

const maxBytes = 4 * 1024 * 1024
const maxRedirects = 5
const timeoutMs = 15_000
const redirects = new Set([301, 302, 303, 307, 308])
const omittedTags = new Set([
  'SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'NAV'
])
const blockTags = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CAPTION', 'DD', 'DIV', 'DL', 'DT',
  'BUTTON', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER',
  'HR', 'LEGEND', 'MAIN', 'NOSCRIPT', 'OL', 'OPTION', 'P', 'PRE', 'SECTION', 'SELECT', 'TABLE', 'UL'
])

function hidden(element: Element): boolean {
  return element.hasAttribute('hidden') || element.getAttribute('aria-hidden')?.toLowerCase() === 'true'
}

function disclosurePanels(doc: Document): Set<Element> {
  const panelsByLabel = new Map<string, Element[]>()
  for (const panel of Array.from(doc.body.querySelectorAll('[aria-labelledby]'))) {
    if (!['group', 'region', 'tabpanel'].includes(panel.getAttribute('role') ?? '')) continue
    for (const label of (panel.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/)) {
      if (!label) continue
      const panels = panelsByLabel.get(label) ?? []
      panels.push(panel)
      panelsByLabel.set(label, panels)
    }
  }
  const disclosed = new Set<Element>()
  const visited = new Set<Element>()
  const pending: Element[] = [doc.body]
  while (pending.length) {
    const element = pending.pop()!
    if (visited.has(element) || omittedTags.has(element.tagName) || (hidden(element) && !disclosed.has(element))) continue
    visited.add(element)
    for (let child = element.lastElementChild; child; child = child.previousElementSibling) pending.push(child)
    const role = element.getAttribute('role')
    if (element.tagName !== 'BUTTON' && role !== 'button' && role !== 'tab') continue
    if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') continue
    const panels: Element[] = []
    for (const id of (element.getAttribute('aria-controls') ?? '').trim().split(/\s+/)) {
      const target = id ? doc.getElementById(id) : null
      if (target) panels.push(target)
    }
    if (element.id && (role === 'tab' || ['true', 'false'].includes(element.getAttribute('aria-expanded') ?? ''))) {
      panels.push(...(panelsByLabel.get(element.id) ?? []))
    }
    for (const panel of panels) {
      if (!hidden(panel) || disclosed.has(panel) || !doc.body.contains(panel)) continue
      // The control only reveals its target. Hidden ancestors still govern it.
      let parent = panel.parentElement
      while (parent && !omittedTags.has(parent.tagName) && (!hidden(parent) || disclosed.has(parent))) {
        if (visited.has(parent)) {
          disclosed.add(panel)
          pending.push(panel)
          break
        }
        parent = parent.parentElement
      }
    }
  }
  return disclosed
}

const loadingPlaceholder = /^(?:loading(?: content| page)?|please wait)[\s.!…]*$/iu
const enableJavaScript = /^(?:please )?enable javascript (?:to (?:view|use) (?:this (?:page|site|website)|continue)|and (?:reload|try again))[.!]?$/iu
const unsupportedBrowser = /^(?:it looks like you[’']re using an |you are using an )?unsupported browser[.!]?$/iu

function checkHtmlContent(doc: Document, text: string): void {
  // Pages can include a notice alongside real content. Check only short
  // responses and require markup that identifies the notice as site UI.
  if (text.length > 512) return
  const lines = text.split(/\n+/u)
  const hasJavaScriptNotice = lines.some((line) => enableJavaScript.test(line)) &&
    Array.from(doc.body.querySelectorAll('noscript')).some((notice) =>
      enableJavaScript.test((notice.textContent ?? '').replace(/\s+/gu, ' ').trim()))
  if (hasJavaScriptNotice && (lines.length === 1 || (
    lines.some((line) => unsupportedBrowser.test(line)) &&
    Array.from(doc.body.querySelectorAll('h1, h2, h3, [role="heading"]')).some((heading) =>
      unsupportedBrowser.test((heading.textContent ?? '').trim())) &&
    !doc.body.querySelector('article, main, p, blockquote, pre, table')
  ))) throw new Error('Source returned a JavaScript or browser compatibility notice')

  if (!loadingPlaceholder.test(lines[lines.length - 1]) || !doc.querySelector('script') ||
    doc.body.querySelector('article, p, blockquote, pre, table')) return
  const hasLoadingStatus = Array.from(doc.body.querySelectorAll('[role="status"], [aria-live]')).some((status) =>
    loadingPlaceholder.test((status.textContent ?? '').trim()))
  if (lines.length === 1 || hasLoadingStatus) {
    throw new Error('Source returned a loading placeholder')
  }
}

function plainHtml(html: string): { title: string; text: string } {
  const doc = createDocument(html)
  const disclosed = disclosurePanels(doc)
  const parts: string[] = []
  const pending: Array<{ node: Node; closing?: boolean }> = [{ node: doc.body }]
  let cellDepth = 0
  // Use a stack so nesting in untrusted HTML doesn't consume the JS call stack.
  while (pending.length) {
    const { node, closing } = pending.pop()!
    if (node.nodeType === 3) {
      parts.push((node.nodeValue ?? '').replace(/\s+/gu, ' '))
      continue
    }
    if (node.nodeType !== 1) continue
    const element = node as Element
    const tag = element.tagName
    if (omittedTags.has(tag) || (hidden(element) && !disclosed.has(element))) {
      continue
    }
    if (tag === 'TD' || tag === 'TH') {
      if (closing) {
        cellDepth--
        continue
      }
      cellDepth++
      pending.push({ node, closing: true })
      const previous = element.previousElementSibling
      if (previous?.tagName === 'TD' || previous?.tagName === 'TH') parts.push(' | ')
    } else if (tag === 'LI') {
      parts.push(cellDepth ? ' ' : closing ? '\n' : '\n- ')
    } else if (tag === 'TR' || tag === 'BR' || blockTags.has(tag)) {
      parts.push(cellDepth ? ' ' : '\n')
    }
    if (closing) continue
    if (tag === 'LI' || tag === 'TR' || blockTags.has(tag)) pending.push({ node, closing: true })
    for (let child = element.lastChild; child; child = child.previousSibling) pending.push({ node: child })
  }
  const text = parts.join('').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  checkHtmlContent(doc, text)
  return { title: doc.title.replace(/\s+/gu, ' ').trim(), text }
}

function readMime(contentType: string): MIMEType {
  let media: MIMEType
  try {
    media = new MIMEType(contentType)
  } catch {
    throw new Error('Source did not report a valid media type')
  }
  if (!['text/html', 'application/xhtml+xml', 'text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values'].includes(media.essence)) {
    throw new Error('Unsupported source media type: ' + media.essence)
  }
  return media
}

export function convertSavedResponse({ url, requestedUrl, raw, contentType, capturedAt }: SavedResponse): CapturedSource {
  if (raw.length > maxBytes) throw new Error('Source exceeds the 4 MiB capture limit')
  const media = readMime(contentType)
  const mime = media.essence
  const html = mime === 'text/html' || mime === 'application/xhtml+xml'
  const charset = media.params.get('charset')
  const { text: decoded, encoding } = decodeImportText(raw, { encoding: charset ?? undefined, html })
  const { title, text } = html ? plainHtml(decoded) : { title: '', text: decoded.replace(/\r\n?/g, '\n').trim() }
  if (!text) throw new Error('Source contains no readable text')
  return {
    url,
    requestedUrl,
    title: Array.from(title || url).slice(0, 240).join(''),
    text,
    raw,
    mime,
    encoding,
    contentType,
    capturedAt,
    sha256: createHash('sha256').update(raw).digest('hex')
  }
}

const nonPublic = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3]
] as const) {
  nonPublic.addSubnet(network, prefix)
}

function validateUrl(input: string, base?: URL): URL {
  const url = new URL(input, base)
  if (url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new Error('Capture requires HTTPS on port 443 without credentials')
  }
  const host = url.hostname.replace(/\.$/, '')
  if (host.startsWith('[')) throw new Error('Capture requires a public IPv4 address')
  if (!host.includes('.') || /\.(?:localhost|local|internal|invalid|test|example|onion|home\.arpa)$/i.test(host)) {
    throw new Error('Capture requires a public hostname')
  }
  // Fragments are never sent to the server.
  url.hash = ''
  return url
}

interface CaptureResponse {
  statusCode?: number
  headers: IncomingHttpHeaders
  body: AsyncIterable<Buffer>
  destroy(): void
}

interface CaptureIO {
  resolve4(host: string, signal: AbortSignal): Promise<string[]>
  get(url: URL, address: string, signal: AbortSignal): Promise<CaptureResponse>
}

const network: CaptureIO = {
  async resolve4(host, signal) {
    const resolver = new Resolver()
    const cancel = (): void => resolver.cancel()
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      // Root the lookup to avoid DNS search suffixes.
      return await resolver.resolve4(host + '.')
    } catch (error) {
      signal.throwIfAborted()
      throw error
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  },
  get(url, address, signal) {
    return new Promise((resolve, reject) => {
      const host = url.hostname.replace(/\.$/, '')
      const req = request({
        hostname: address,
        family: 4,
        path: url.pathname + url.search,
        servername: isIP(host) ? '' : host,
        rejectUnauthorized: true,
        checkServerIdentity: (_servername, cert) => checkServerIdentity(host, cert),
        agent: false,
        signal,
        headers: {
          Host: url.host,
          Accept: 'text/html,application/xhtml+xml,text/plain,text/markdown,text/csv,text/tab-separated-values',
          'Accept-Encoding': 'identity',
          'User-Agent': 'Nodebook Research'
        }
      }, (response) => {
        resolve({
          statusCode: response.statusCode,
          headers: response.headers,
          body: response,
          destroy: () => { response.destroy() }
        })
      })
      req.on('error', reject)
      req.end()
    })
  }
}

async function readBody(response: CaptureResponse, signal: AbortSignal): Promise<Buffer> {
  if (Number(response.headers['content-length']) > maxBytes) {
    throw new Error('Source exceeds the 4 MiB capture limit')
  }
  const parts: Buffer[] = []
  let size = 0
  for await (const part of response.body) {
    signal.throwIfAborted()
    size += part.length
    if (size > maxBytes) throw new Error('Source exceeds the 4 MiB capture limit')
    parts.push(part)
  }
  return Buffer.concat(parts, size)
}

export function createSourceCapture(io: CaptureIO): (input: string, signal: AbortSignal) => Promise<CapturedSource> {
  return async (input, signal) => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    deadline.throwIfAborted()
    let url = validateUrl(input)
    const requestedUrl = input.trim()
    for (let hop = 0; ; hop++) {
      const host = url.hostname.replace(/\.$/, '')
      const addresses = isIP(host) ? [host] : await io.resolve4(host, deadline)
      deadline.throwIfAborted()
      if (!addresses.length) throw new Error('Source hostname has no IPv4 address')
      if (addresses.some((address) => isIP(address) !== 4 || nonPublic.check(address))) {
        throw new Error('Capture requires public IPv4 addresses at every hop')
      }
      const response = await io.get(url, addresses[0], deadline)
      try {
        deadline.throwIfAborted()
        const status = response.statusCode ?? 0
        if (redirects.has(status)) {
          if (hop === maxRedirects) throw new Error('Source exceeds the five redirect limit')
          if (!response.headers.location) throw new Error('Source redirect has no location')
          url = validateUrl(response.headers.location, url)
          continue
        }
        if (status < 200 || status >= 300 || status === 206) throw new Error('Source returned HTTP ' + status)
        const contentType = response.headers['content-type'] ?? ''
        readMime(contentType)
        const encoding = response.headers['content-encoding']
        if (encoding && encoding.trim().toLowerCase() !== 'identity') {
          throw new Error('Unsupported source content encoding: ' + encoding)
        }
        const raw = await readBody(response, deadline)
        deadline.throwIfAborted()
        return convertSavedResponse({ requestedUrl, url: url.href, raw, contentType, capturedAt: new Date().toISOString() })
      } finally {
        response.destroy()
      }
    }
  }
}

export const capturePublicSource = createSourceCapture(network)
