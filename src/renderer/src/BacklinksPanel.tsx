import { FigureSources } from './Figures'
import { useEffect, useState } from 'react'
import type { MarkdownFile, Backlink, Outbound } from '@shared/types'
import { parseCitations, type NoteCitation, type NoteDocument } from './citations'
import { noteGist, quoteLine, unionCitations, type NoteGist } from './twins'
import { compareNoteNames } from './compareNoteNames'
import { parseProperty } from '@shared/properties'
import { HeadingList } from './HeadingList'
import type { Outline } from './editor/headings'

/** Does a search for this property, or for this value of it, mean what it says?
 *  A name in a YAML header can hold characters the search box reads otherwise. */
function searchable(relation: string, value?: string): boolean {
  const read = parseProperty(value === undefined ? `${relation}::` : `${relation}:: ${value}`)
  return read?.property === relation && (value === undefined ? !read.value : !!read.value?.plain && read.value.text === value)
}

interface Props {
  active: MarkdownFile
  files: MarkdownFile[]
  onOpen: (f: MarkdownFile) => void
  /** Put this text in the sidebar search. */
  onSearch: (text: string) => void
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
  /** The note's headings, listed when there is more than one. */
  outline?: Outline | null
  onOpenHeading: (index: number) => void
  onHeadingMenu: (index: number, x: number, y: number) => void
}

/** A twin note as this panel shows it: its name, what it says, what it cites. */
interface TwinView {
  path: string
  name: string
  gist: NoteGist
  citations: NoteCitation[]
}

/** Use a native action only when the destination exists. */
function NoteRow({ label, target, className, onOpen }: {
  label: string
  target?: MarkdownFile
  className: string
  onOpen: Props['onOpen']
}) {
  return target ? (
    <button type="button" className={`inspector-row is-link ${className}`} title={target.rel}
      onClick={() => onOpen(target)}>{label}</button>
  ) : <span className={`inspector-row ${className}`}>{label}</span>
}

function byRelation<T extends { relation: string }>(items: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const group = groups.get(item.relation)
    if (group) group.push(item)
    else groups.set(item.relation, [item])
  }
  return [...groups]
}

function relationLabel(relation: string): string {
  return relation === 'links_to' ? 'Note links' : relation.replace(/_/g, ' ')
}

function compareRows(a: { label: string; path: string }, b: { label: string; path: string }): number {
  return compareNoteNames(a.label, b.label) || compareNoteNames(a.path, b.path)
}

export function BacklinksPanel({
  active,
  files,
  onOpen,
  onSearch,
  resolveTarget,
  citations,
  onOpenCitation,
  document,
  onOpenOriginal,
  reloadKey,
  outline,
  onOpenHeading,
  onHeadingMenu
}: Props) {
  const [connections, setConnections] = useState<{ incoming: Backlink[]; outgoing: Outbound[] } | 'error' | null>(null)
  const [twins, setTwins] = useState<TwinView[]>([])

  useEffect(() => {
    let ignore = false
    void Promise.all([
      window.nodebook.backlinksToFile(active.path),
      window.nodebook.outbound(active.path)
    ]).then(([incoming, outgoing]) => {
      if (!ignore) setConnections({ incoming, outgoing })
    }).catch(() => { if (!ignore) setConnections('error') })

    return () => {
      ignore = true
    }
  }, [active.path, reloadKey])

  // What the note's confirmed twins say. Read fresh each time, because a twin is
  // an ordinary file the user can edit. The section is decoration: a twin that
  // will not read is skipped, never an error.
  useEffect(() => {
    let ignore = false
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

  const cites = unionCitations(citations ?? [], twins)
  const twinPaths = new Set(twins.map(twin => twin.path))
  const citedPaths = new Set(cites.filter(c => onOpenCitation && !c.quoteOnly && !c.vaultSnapshot)
    .map(c => resolveTarget(c.source)?.path).filter(Boolean))
  const loaded = connections && connections !== 'error' ? connections : null
  const outboundGroups = byRelation((loaded?.outgoing ?? []).map(({ relation, object, plain }) => {
    const target = plain ? undefined : resolveTarget(object)
    return { relation, label: object, plain, target, path: target?.path ?? '' }
  }).filter(({ relation, path }) => {
    if (!path) return true
    return path !== active.path && !(relation === 'same_as' && twinPaths.has(path)) &&
      !(relation === 'links_to' && citedPaths.has(path))
  }))
  const backlinkGroups = byRelation((loaded?.incoming ?? []).filter(item =>
    item.source_file !== active.path && !(item.relation === 'same_as' && twinPaths.has(item.source_file)))
    .map(({ relation, source_file: path }) => {
      const target = files.find(f => f.path === path)
      const label = target?.name ?? path.split(/[\\/]/).pop()!.replace(/\.md$/i, '')
      return { relation, label, target, path }
    }))
  const hasProperties = outboundGroups.some(([key]) => key !== 'links_to')
  let website: URL | undefined
  if (document?.path && !document.hash && /^https?:\/\//i.test(document.path)) {
    try { website = new URL(document.path) } catch { /* Show a malformed origin as text. */ }
  }

  return (
    <aside className="backlinks" aria-label="Note connections">
      {outline && outline.headings.length > 1 &&
        <HeadingList outline={outline} onOpen={onOpenHeading} onContextMenu={onHeadingMenu} />}
      {document && (
        <section className="sources">
          <h2>{document.vaultSnapshot ? 'Vault snapshot' : 'Source document'}</h2>
          {website ? (
            <a className="inspector-row inspector-website is-link" href={website.href}
              target="_blank" rel="noreferrer" title={website.href} aria-label={`Open source website · ${website.host}`}>
              {website.host}<span aria-hidden="true"> ↗</span>
            </a>
          ) : (
            <p className="backlinks-empty source-document-path">
              {document.path ?? (document.vaultSnapshot ? 'Saved text from the vault distill run.' : 'Imported document')}
            </p>
          )}
          {document.hash && document.path && onOpenOriginal && (
            <button type="button" className="source-open-original inspector-row is-link" onClick={onOpenOriginal}>Open original</button>
          )}
        </section>
      )}
      <FigureSources key={active.path} path={active.path} revision={reloadKey} />
      {twins.length > 0 && (
        <section className="same-as">
          <h2>Same as</h2>
          {twins.map(twin => (
            <div key={twin.path} className="same-as-twin">
              <NoteRow label={twin.name} target={files.find(f => f.path === twin.path)}
                className="outbound-item same-as-name" onOpen={onOpen} />
              {twin.gist.summary && <p className="same-as-summary">{twin.gist.summary}</p>}
              {twin.gist.quotes.map((q, i) => <div key={i} className="source-quote same-as-quote">“{q}”</div>)}
            </div>
          ))}
        </section>
      )}
      {cites.length > 0 && (
        <section className="sources">
          <h2>Sources</h2>
          {cites.map((c, i) => {
            const target = resolveTarget(c.source)
            const available = !c.quoteOnly && onOpenCitation && (c.vaultSnapshot
              ? Boolean(c.quote && (c.vaultSnapshotId || target)) : Boolean(target))
            const title = c.source || 'Source excerpt'
            const repeatedTitle = c.where && (title === c.where || title.replace(/^Source \d+ - /, '') === c.where)
            const location = repeatedTitle ? undefined : c.where
            const content = <>
              <span className="cite-title">{repeatedTitle ? c.where : title}</span>
              {location && <span className="source-span">{location}</span>}
              {!location && !c.quote && !c.quoteOnly && <span className="source-span">Characters {c.start}–{c.end}</span>}
              {c.from && <span className="source-from">from {c.from}</span>}
              {c.quote && <span className="source-quote">“{quoteLine(c.quote)}”</span>}
              {!available && <span className="source-from">{c.quoteOnly
                ? c.source ? 'Source position unverified' : 'Excerpt only'
                : 'Source unavailable'}</span>}
            </>
            return available ? (
              <button key={i} className="inspector-row source-cite is-link" type="button"
                title={`Open ${title} at characters ${c.start}–${c.end}`} onClick={() => onOpenCitation(c, i)}>
                {content}
              </button>
            ) : <div key={i} className="inspector-row source-cite">{content}</div>
          })}
        </section>
      )}
      {outboundGroups.length > 0 && (
        <section>
          <h2>{hasProperties ? 'Links & properties' : 'Linked notes'}</h2>
          {outboundGroups.map(([relation, items]) => (
            <div key={relation}>
              {relation === 'links_to' || !searchable(relation)
                ? hasProperties && <h3 className="outbound-relation" title={relation}>{relationLabel(relation)}</h3>
                : <h3 className="outbound-relation">
                    <button type="button" className="property-search" title={`Search for ${relation}::`}
                      onClick={() => onSearch(`${relation}::`)}>{relationLabel(relation)}</button>
                  </h3>}
              {items.sort(compareRows).map(item => item.plain && searchable(relation, item.label)
                ? <button key={`text:${item.label}`} type="button" className="inspector-row outbound-item property-search"
                    title={`Search for ${relation}:: ${item.label}`}
                    onClick={() => onSearch(`${relation}:: ${item.label}`)}>{item.label}</button>
                : <NoteRow key={item.label} label={item.label} target={item.target}
                    className="outbound-item" onOpen={onOpen} />)}
            </div>
          ))}
        </section>
      )}
      {backlinkGroups.length > 0 && (
        <section>
          <h2>Backlinks</h2>
          {backlinkGroups.map(([relation, items]) => (
            <div key={relation}>
              {(relation !== 'links_to' || backlinkGroups.length > 1) &&
                <h3 className="backlinks-relation" title={relation}>{relationLabel(relation)}</h3>}
              {items.sort(compareRows).map(item => <NoteRow key={item.path} label={item.label} target={item.target}
                className="backlinks-item" onOpen={onOpen} />)}
            </div>
          ))}
        </section>
      )}
      {!outboundGroups.length && !backlinkGroups.length && !cites.length && !twins.length && !document && (
        <section>
          <h2>Connections</h2>
          {loaded && <p className="backlinks-empty">No connections yet. Add a <code>[[link]]</code> or a <code>key:: value</code> field.</p>}
        </section>
      )}
      {connections === 'error' && <p className="backlinks-empty" role="status">Couldn’t load note connections.</p>}
    </aside>
  )
}
