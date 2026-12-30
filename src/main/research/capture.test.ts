import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { convertSavedResponse, createSourceCapture } from './capture'

const saved = {
  requestedUrl: 'https://www.example.org/start',
  url: 'https://www.example.org/fees',
  contentType: 'text/html; charset=utf-8',
  raw: readFileSync(new URL('./fixtures/source.html', import.meta.url)),
  capturedAt: '2026-11-01T10:00:00.000Z'
}

function response(statusCode: number, headers: IncomingHttpHeaders, parts: Buffer[] = []) {
  return {
    statusCode,
    headers,
    body: (async function* () { yield* parts })(),
    destroy: vi.fn()
  }
}

describe('saved research response', () => {
  it('preserves source bytes and provenance while extracting ordered text', () => {
    const result = convertSavedResponse(saved)
    expect(result).toMatchObject({
      requestedUrl: saved.requestedUrl,
      url: saved.url,
      capturedAt: saved.capturedAt,
      title: 'Coûts & frais',
      mime: 'text/html',
      contentType: 'text/html; charset=utf-8',
      raw: saved.raw,
      sha256: createHash('sha256').update(saved.raw).digest('hex')
    })
    expect(result.text).toBe(
      'Frais de placement\n\nÉchéance et coûts de gestion.\n\n- Entrée\n\n- Sortie\n\nBarème\n\nPoste | Taux\n\nGestion | 0,40 %'
    )
  })

  it('honors HTTP and HTML charset declarations', () => {
    const raw = Buffer.from('<meta charset="windows-1252"><p>Frais à 10 \x80.</p>', 'latin1')
    expect(convertSavedResponse({ ...saved, contentType: 'text/html', raw }).text).toBe('Frais à 10 €.')
    expect(convertSavedResponse({
      ...saved, raw: Buffer.from('10 \x80', 'latin1'), contentType: 'text/plain; charset=windows-1252'
    }).text).toBe('10 €')
    expect(convertSavedResponse({
      ...saved, raw: Buffer.from([0x83, 0x4a]), contentType: 'text/plain; version=1; charset="cp932"'
    }).text).toBe('カ')
  })

  it.each([
    [
      'loading placeholder',
      `<title>Reader</title><script src="reader.js"></script><header><a href="/">Library</a></header>
      <main><h1>Chapter 1</h1><label>Original <input type="radio"></label>
      <div><div role="heading"><div aria-live="polite"><span>Loading...</span></div></div>
      <div><div></div></div></div></main>`
    ],
    [
      'JavaScript or browser compatibility notice',
      `<title>Library</title><site-layout unresolved></site-layout><script src="site.js"></script>
      <div class="hidden"><h1>Oh no!</h1><h3>It looks like you're using an unsupported browser.</h3>
      <h3>The site works well on modern versions of <a href="/firefox">Firefox</a>.</h3>
      <button>Try using the modern version anyway</button></div>
      <noscript>Please enable JavaScript to view this website.</noscript>`
    ],
    ['loading placeholder', '<script src="site.js"></script><div>Loading…</div>'],
    ['JavaScript or browser compatibility notice', '<body><noscript>Please enable JavaScript to use this site.</noscript></body>']
  ])('rejects a saved response that serves a %s', (error, html) => {
    expect(() => convertSavedResponse({ ...saved, raw: Buffer.from(html) })).toThrow(error)
  })

  it.each([
    ['<p>色即是空</p>', '色即是空'],
    ['<script src="site.js"></script><p>Loading…</p>', 'Loading…'],
    ['<script src="site.js"></script><main><p>Alle Menschen sind frei.</p><div role="status">Loading…</div></main>', 'Alle Menschen sind frei.'],
    ['<h1>Unsupported browser</h1><p>Browser compatibility changed in May.</p><noscript>Please enable JavaScript to view this website.</noscript>', 'Browser compatibility changed in May.'],
    ['<article><blockquote>Please enable JavaScript to view this website.</blockquote></article>', 'Please enable JavaScript to view this website.']
  ])('preserves authored text in %s', (html, expected) => {
    expect(convertSavedResponse({ ...saved, raw: Buffer.from(html) }).text).toContain(expected)
  })

  it('preserves loading as authored plain text', () => {
    expect(convertSavedResponse({
      ...saved, raw: Buffer.from('Loading…'), contentType: 'text/plain'
    }).text).toBe('Loading…')
  })

  it('bounds display titles and preserves substantive form and fallback text', () => {
    const title = '💶'.repeat(300)
    const raw = Buffer.from(`<title>${title}</title><form>
      <fieldset><legend>Applications</legend>
      <label>Choose your canton <select><option>Vaud</option><option>Genève</option></select></label>
      <p>Allow ten working days.</p><button>Apply now</button></fieldset></form>
      <noscript><p>In person by appointment.</p></noscript>`)
    const result = convertSavedResponse({ ...saved, raw })
    expect(result.title).toBe('💶'.repeat(240))
    expect(result.raw).toEqual(raw)
    expect(result.text.replace(/\s+/g, ' ')).toBe(
      'Applications Choose your canton Vaud Genève Allow ten working days. Apply now In person by appointment.'
    )
  })

  it('retains collapsed eligibility tables and tabs with reader-operated controls', () => {
    const raw = Buffer.from(`<h2><button id="trigger" aria-controls="rules" aria-expanded="false">Führerschein</button></h2>
      <div id="rules" role="group" aria-labelledby="trigger" aria-hidden="true" hidden>
        <table><caption>Voraussetzungen</caption><tr><th>Merkmal</th><th>Regel</th></tr>
        <tr><td>Mindestalter</td><td>17 Jahre für ein Auto</td></tr></table>
        <button id="tab" role="tab">Ausnahmen</button>
        <section role="tabpanel" hidden aria-labelledby="tab"><p>Ausnahmen prüfen</p></section>
        <span aria-hidden="true">Decorative symbol</span>
      </div>
      <span id="fake" aria-controls="decorative">Plain label</span>
      <p id="decorative" hidden>Do not include an unrelated hidden paragraph.</p>
      <button hidden aria-controls="another">Invisible control</button>
      <p id="another" aria-hidden="true">Do not include content exposed only by an invisible control.</p>
      <button aria-expanded="false" id="extra-trigger">Gemeinde</button>
      <section role="region" hidden aria-labelledby="extra-trigger">Antrag einreichen.</section>`)
    const { text } = convertSavedResponse({ ...saved, raw })
    expect(text).toMatch(/Führerschein\s+Voraussetzungen\s+Merkmal \| Regel\s+Mindestalter \| 17 Jahre für ein Auto/)
    expect(text).toMatch(/Ausnahmen\s+Ausnahmen prüfen/)
    expect(text).toMatch(/Gemeinde\s+Antrag einreichen/)
    expect(text).not.toMatch(/Decorative symbol|Do not include|Invisible control/)
  })

  it('reports unsupported media and empty visible content', () => {
    expect(() => convertSavedResponse({ ...saved, contentType: 'application/pdf' })).toThrow('Unsupported source media type')
    expect(() => convertSavedResponse({ ...saved, raw: Buffer.from('<script>empty</script>') })).toThrow('no readable text')
  })
})

describe('public web capture boundary', () => {
  const controller = () => new AbortController()

  it('validates and pins each redirect hop and retains both URLs', async () => {
    const redirect = response(301, { location: 'https://docs.example.org/fees' })
    const success = response(200, { 'content-type': saved.contentType }, [saved.raw])
    const resolve4 = vi.fn().mockResolvedValueOnce(['1.1.1.1']).mockResolvedValueOnce(['9.9.9.9'])
    const get = vi.fn().mockResolvedValueOnce(redirect).mockResolvedValueOnce(success)
    const capture = createSourceCapture({ get, resolve4 })
    const input = saved.requestedUrl + '#notes'
    const result = await capture(input, controller().signal)
    expect(resolve4.mock.calls.map(([host]) => host)).toEqual(['www.example.org', 'docs.example.org'])
    expect(get.mock.calls.map(([url, address]) => [url.href, address])).toEqual([
      [saved.requestedUrl, '1.1.1.1'], ['https://docs.example.org/fees', '9.9.9.9']
    ])
    expect(result).toMatchObject({ requestedUrl: input, url: 'https://docs.example.org/fees', raw: saved.raw })
    expect(redirect.destroy).toHaveBeenCalledOnce()
    expect(success.destroy).toHaveBeenCalledOnce()
  })

  it.each([
    'http://www.example.org', 'https://www.example.org:444', 'https://name:pass@www.example.org',
    'https://localhost', 'https://printer.local', 'https://router.home.arpa',
    'https://[2001:4860:4860::8888]', 'https://127.0.0.1', 'https://10.0.0.1',
    'https://169.254.0.1', 'https://100.64.0.1', 'https://224.0.0.1', 'https://240.0.0.1'
  ])('rejects an out-of-scope URL before connecting (%s)', async (url) => {
    const resolve4 = vi.fn()
    const get = vi.fn()
    await expect(createSourceCapture({ get, resolve4 })(url, controller().signal)).rejects.toThrow()
    expect(resolve4).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()
  })

  it('rejects a host with any non-public address before the redirect connects', async () => {
    const resolve4 = vi.fn().mockResolvedValueOnce(['1.1.1.1']).mockResolvedValueOnce(['1.1.1.1', '192.168.1.4'])
    const get = vi.fn().mockResolvedValue(response(302, { location: 'https://docs.example.org/fees' }))
    await expect(createSourceCapture({ get, resolve4 })(saved.url, controller().signal)).rejects.toThrow('public IPv4')
    expect(get).toHaveBeenCalledOnce()
  })

  it('checks HTTPS on redirects and bounds redirect loops', async () => {
    const resolve4 = vi.fn().mockResolvedValue(['1.1.1.1'])
    const get = vi.fn().mockResolvedValue(response(302, { location: 'http://docs.example.org/fees' }))
    const capture = createSourceCapture({ get, resolve4 })
    await expect(capture(saved.url, controller().signal)).rejects.toThrow('requires HTTPS')
    expect(get).toHaveBeenCalledOnce()
    get.mockClear().mockResolvedValue(response(302, { location: '/again' }))
    await expect(capture(saved.url, controller().signal)).rejects.toThrow('five redirect limit')
    expect(get).toHaveBeenCalledTimes(6)
  })

  it('limits streamed entity bytes without a content-length header', async () => {
    const chunk = Buffer.alloc(1024 * 1024)
    const tooBig = response(200, { 'content-type': 'text/html' }, Array(5).fill(chunk))
    const capture = createSourceCapture({
      resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
      get: vi.fn().mockResolvedValue(tooBig)
    })
    await expect(capture(saved.url, controller().signal)).rejects.toThrow('4 MiB')
    expect(tooBig.destroy).toHaveBeenCalledOnce()
  })

  it('bounds the whole redirect chain with one deadline', async () => {
    const timeout = controller()
    const timeoutFactory = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    try {
      const redirect = response(302, { location: '/again' })
      const signals: AbortSignal[] = []
      const get = vi.fn(async (_url: URL, _address: string, signal: AbortSignal) => {
        signals.push(signal)
        if (signals.length === 2) timeout.abort(new Error('capture deadline'))
        return redirect
      })
      const capture = createSourceCapture({ resolve4: vi.fn().mockResolvedValue(['1.1.1.1']), get })
      await expect(capture(saved.url, controller().signal)).rejects.toThrow('capture deadline')
      expect(timeoutFactory).toHaveBeenCalledExactlyOnceWith(15_000)
      expect(signals).toHaveLength(2)
      expect(signals[1]).toBe(signals[0])
    } finally {
      timeoutFactory.mockRestore()
    }
  })

  it('reports unsupported content encoding and truncated content status', async () => {
    const headers = { 'content-type': saved.contentType, 'content-encoding': 'gzip' }
    const compressed = response(200, headers, [saved.raw])
    const partial = response(206, { 'content-type': saved.contentType }, [saved.raw])
    const get = vi.fn().mockResolvedValueOnce(compressed).mockResolvedValueOnce(partial)
    const capture = createSourceCapture({ resolve4: vi.fn().mockResolvedValue(['1.1.1.1']), get })
    await expect(capture(saved.url, controller().signal)).rejects.toThrow('Unsupported source content encoding')
    await expect(capture(saved.url, controller().signal)).rejects.toThrow('HTTP 206')
    expect(compressed.destroy).toHaveBeenCalledOnce()
    expect(partial.destroy).toHaveBeenCalledOnce()
  })

  it('propagates cancellation through the capture transport', async () => {
    const abort = controller()
    const get = vi.fn(async (_url: URL, _address: string, signal: AbortSignal) => {
      abort.abort(new Error('cancelled capture'))
      signal.throwIfAborted()
      return response(200, {})
    })
    const capture = createSourceCapture({ resolve4: vi.fn().mockResolvedValue(['1.1.1.1']), get })
    await expect(capture(saved.url, abort.signal)).rejects.toThrow('cancelled capture')
  })
})
