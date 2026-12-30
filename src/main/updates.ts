const LATEST = 'https://api.github.com/repos/mrbald/nodebook/releases/latest'

const numbers = (version: string): number[] | null =>
  /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number) ?? null

/** The version of the newest release when it is newer than `current`, else null.
 *  Throws when there is no clear answer. GitHub learns only that a copy of
 *  Nodebook asked. */
export async function newerRelease(
  current: string, fetch: (url: string, init: RequestInit) => Promise<Response>
): Promise<string | null> {
  const response = await fetch(LATEST, {
    headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) throw new Error(`GitHub answered with error ${response.status}.`)
  const tag = String(((await response.json()) as { tag_name?: unknown } | null)?.tag_name)
  const latest = numbers(tag)
  const mine = numbers(current)
  if (!latest || !mine) throw new Error('GitHub named a version that Nodebook cannot read.')
  const at = latest.findIndex((part, i) => part !== mine[i])
  return at >= 0 && latest[at] > mine[at] ? latest.join('.') : null
}
