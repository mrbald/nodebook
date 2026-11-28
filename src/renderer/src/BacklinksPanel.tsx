import { FigureSources } from './Figures'
import { useEffect, useRef, useState } from 'react'
import type { MarkdownFile, Backlink, Outbound } from '@shared/types'
import { parseCitations, type NoteCitation, type NoteDocument } from './citations'
import { noteGist, quoteLine, unionCitations, type NoteGist } from './twins'

interface Props {
  active: MarkdownFile
  files: MarkdownFile[]
  onOpen: (f: MarkdownFile) => void
  resolveTarget: (name: string) => MarkdownFile | undefined
  /** Provenance citations from the note's frontmatter (distilled notes). */
  citations?: NoteCitation[]
  /** Open a citation's source note at the cited span. */
  onOpenCitation?: (c: NoteCitation, index: number) => void
  /** Set when this note IS a converted document — drives "Open original". */
  document?: NoteDocument | null
  /** Open the file the document was converted from (main resolves the path). */
  onOpenOriginal?: () => void
  /** Bumped when the index changed, so a `same_as` ticked just now shows up
   *  without reopening the note. */
  reloadKey?: number
}

/** A twin note as this panel shows it: its name, what it says, what it cites. */
interface TwinView {
  path: string
  name: string
  gist: NoteGist
  citations: NoteCitation[]
}

export function BacklinksPanel({
  active,
  files,
  onOpen,
  resolveTarget,
  citations,
  onOpenCitation,
  document,
  onOpenOriginal,
  reloadKey
}: Props) {
  const [backlinks, setBacklinks] = useState<Backlink[]>([])
  const [outbound, setOutbound] = useState<Outbound[]>([])
  const [twins, setTwins] = useState<TwinView[]>([])
  /** The note the current `twins` were loaded for (see the effect below). */
  const twinsFor = useRef<string | null>(null)

  useEffect(() => {
    let ignore = false
    Promise.all([
      window.nodebook.backlinksToFile(active.path),
      window.nodebook.outbound(active.path)
    ]).then(([incoming, out]) => {
      if (ignore) return
      setBacklinks(incoming)
      setOutbound(out.filter((o) => resolveTarget(o.object)?.path !== active.path))
    })

    return () => {
      ignore = true
    }
  }, [active.path, reloadKey, resolveTarget])

  // What the note's confirmed twins say. Read fresh each time, because a twin is
  // an ordinary file the user can edit. The section is decoration: a twin that
  // will not read is skipped, never an error.
  useEffect(() => {
    let ignore = false
    // Clear only on a note switch: the previous note's twins must not linger
    // under the new one. A reload for the same note (the index changed — every
    // autosave does that) keeps the section up until the fresh answer lands,
    // instead of blinking it out at each pause in typing.
    if (twinsFor.current !== active.path) {
      twinsFor.current = active.path
      setTwins([])
    }

    void window.nodebook
      .sameAs(active.path)
      .then(async (list) => {
        if (ignore) return
        const views = await Promise.all(
          list.map(async (t): Promise<TwinView | null> => {
            const content = await window.nodebook.readFile(t.path).catch(() => null)
            if (content === null) return null
            return { ...t, gist: noteGist(content), citations: parseCitations(content) }
          })
        )
        if (ignore) return
        setTwins(views.filter((v): v is TwinView => v !== null))
      })
      .catch(() => {
        // No twins to show is the honest fallback — the panel never errors.
      })

    return () => {
      ignore = true
    }
  }, [active.path, reloadKey])

  const groupBy = <T,>(items: T[], key: (t: T) => string): [string, T[]][] => {
    const acc: Record<string, T[]> = {}
    for (const it of items) (acc[key(it)] ??= []).push(it)
    return Object.entries(acc)
  }

  // Confirmed twins already have a dedicated section below.
  const twinPaths = new Set(twins.map((t) => t.path))
  const shownOutbound = outbound.filter(
    (o) => !(o.relation === 'same_as' && twinPaths.has(resolveTarget(o.object)?.path ?? ''))
  )
  const shownBacklinks = backlinks.filter(
    (b) => !(b.relation === 'same_as' && twinPaths.has(b.source_file))
  )

  const outboundGroups = groupBy(shownOutbound, (o) => o.relation)
  const backlinkGroups = groupBy(shownBacklinks, (b) => b.relation)

  // Both notes' provenance in one list: the note's own citations first, then
  // each twin's, labelled, and nothing said twice.
  const cites = unionCitations(citations ?? [], twins)

  return (
    <div className="backlinks">
      {document && (
        <section className="sources">
          <h2>{document.vaultSnapshot ? 'Vault snapshot' : 'Source document'}</h2>
          <p className="backlinks-empty source-document-path">
            {document.path ?? (document.vaultSnapshot ? 'Saved text from the vault distill run.' : 'This note is a document brought in by Distill.')}
          </p>
          {document.hash && document.path && onOpenOriginal && (
            <button className="graph-ctl source-open-original" onClick={onOpenOriginal}>
              Open original
            </button>
          )}
        </section>
      )}
      <FigureSources key={active.path} path={active.path} revision={reloadKey} />
      {twins.length > 0 && (
        <section className="same-as">
          <h2>Same as</h2>
          {twins.map((twin) => {
            const target = files.find((f) => f.path === twin.path)
            return (
              <div key={twin.path} className="same-as-twin">
                <div
                  className={`outbound-item same-as-name${target ? ' is-link' : ''}`}
                  title={target ? `Open ${twin.name}` : undefined}
                  role={target ? 'button' : undefined}
                  tabIndex={target ? 0 : undefined}
                  onClick={() => target && onOpen(target)}
                  onKeyDown={(e) => {
                    if (target && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      onOpen(target)
                    }
                  }}
                >
                  {twin.name}
                </div>
                {twin.gist.summary && <p className="same-as-summary">{twin.gist.summary}</p>}
                {twin.gist.quotes.map((q, i) => (
                  <div key={i} className="source-quote same-as-quote">
                    “{q}”
                  </div>
                ))}
              </div>
            )
          })}
        </section>
      )}
      {cites.length > 0 && (
        <section className="sources">
          <h2>Sources</h2>
          {cites.map((c, i) => c.quoteOnly ? (
            <div key={i} className="outbound-item source-cite">
              <div>
                {c.source || 'Source excerpt'} {c.where && <span className="source-span">{c.where}</span>}
                <span className="source-from"> · {c.source ? 'Source position unverified' : 'Excerpt only'}</span>
                {c.from && <span className="source-from"> from {c.from}</span>}
              </div>
              {c.quote && <div className="source-quote">“{quoteLine(c.quote)}”</div>}
            </div>
          ) : (
            <div
              key={i}
              className="outbound-item is-link source-cite"
              role="button"
              tabIndex={0}
              title={`Open ${c.source} at characters ${c.start}–${c.end}`}
              onClick={() => onOpenCitation?.(c, i)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onOpenCitation?.(c, i)
                }
              }}
            >
              <div>
                📄 {c.source}{' '}
                <span className="source-span">{c.where ?? `${c.start}–${c.end}`}</span>
                {c.from && <span className="source-from"> from {c.from}</span>}
              </div>
              {c.quote && <div className="source-quote">“{quoteLine(c.quote)}”</div>}
            </div>
          ))}
        </section>
      )}
      {shownOutbound.length === 0 &&
      shownBacklinks.length === 0 &&
      cites.length === 0 &&
      twins.length === 0 &&
      !document ? (
        <>
          <h2>Connections</h2>
          <p className="backlinks-empty">
            No connections yet. Add a <code>[[link]]</code> or a{' '}
            <code>key:: value</code> field.
          </p>
        </>
      ) : (
        <>
          {outboundGroups.length > 0 && (
            <section>
              <h2>Links &amp; properties</h2>
              {outboundGroups.map(([relation, items]) => (
                <div key={relation}>
                  <div className="outbound-relation">{relation}</div>
                  {items.map((item) => {
                    const target = resolveTarget(item.object)
                    return (
                      <div
                        key={relation + '|' + item.object}
                        className={`outbound-item${target ? ' is-link' : ''}`}
                        title={target ? `Open ${item.object}` : undefined}
                        role={target ? 'button' : undefined}
                        tabIndex={target ? 0 : undefined}
                        onClick={() => target && onOpen(target)}
                        onKeyDown={(e) => {
                          if (target && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault()
                            onOpen(target)
                          }
                        }}
                      >
                        {item.object}
                      </div>
                    )
                  })}
                </div>
              ))}
            </section>
          )}

          <section>
            <h2>Backlinks</h2>
            {backlinkGroups.length === 0 ? (
              <p className="backlinks-empty">No backlinks.</p>
            ) : (
              backlinkGroups.map(([relation, items]) => (
                <div key={relation}>
                  <div className="backlinks-relation">{relation}</div>
                  {items.map((item) => {
                    const baseName = item.source_file
                      .replace(/\\/g, '/')
                      .split('/')
                      .pop()!
                      .replace(/\.md$/i, '')
                    const target = files.find((f) => f.path === item.source_file)
                    return (
                      <div
                        key={item.source_file + '|' + item.relation}
                        className="backlinks-item"
                        role={target ? 'button' : undefined}
                        tabIndex={target ? 0 : undefined}
                        onClick={() => target && onOpen(target)}
                        onKeyDown={(e) => {
                          if (target && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault()
                            onOpen(target)
                          }
                        }}
                      >
                        {baseName}
                      </div>
                    )
                  })}
                </div>
              ))
            )}
          </section>
        </>
      )}
    </div>
  )
}
