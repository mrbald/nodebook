import { describe, expect, it, vi } from 'vitest'
import { newerRelease } from './updates'

const github = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }))

describe('newerRelease', () => {
  it.each([
    ['v0.4.0', '0.4.0'], ['v0.3.1', '0.3.1'], ['v1.0.0', '1.0.0'], ['v0.10.0', '0.10.0'],
    ['v0.3.0', null], ['v0.2.9', null], ['v0.2.10', null]
  ])('compares %s with 0.3.0', async (tag, newer) => {
    expect(await newerRelease('0.3.0', github({ tag_name: tag }))).toBe(newer)
  })

  it('says nothing about the reader', async () => {
    const fetch = github({ tag_name: 'v0.3.0' })
    await newerRelease('0.3.0', fetch)
    expect(fetch.mock.calls).toEqual([[
      'https://api.github.com/repos/mrbald/nodebook/releases/latest',
      { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', signal: expect.any(AbortSignal) }
    ]])
  })

  it('never takes an unclear answer for "up to date"', async () => {
    await expect(newerRelease('0.3.0', github({}, 403))).rejects.toThrow('error 403')
    for (const body of [{}, null, { tag_name: 'nightly' }, { tag_name: 'v0.4.0-beta' }]) {
      await expect(newerRelease('0.3.0', github(body))).rejects.toThrow('cannot read')
    }
  })
})
