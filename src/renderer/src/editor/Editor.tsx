import { OpenFigure } from '../Figures'
import { useContext, useEffect, useMemo, useRef } from 'react'
import { EditorView, keymap, drawSelection, highlightActiveLine } from '@codemirror/view'
import { EditorState, type Extension } from '@codemirror/state'
import { history, defaultKeymap, historyKeymap } from '@codemirror/commands'
import { indentOnInput } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { GFM } from '@lezer/markdown'
import { autocompletion, completionKeymap } from '@codemirror/autocomplete'
import { searchKeymap } from '@codemirror/search'
import { useCodeMirror } from './useCodeMirror'
import { findInReading } from './findInReading'
import { livePreview } from './livePreview'
import { noteLists } from './noteLists'
import { noteMaps, refreshMaps, type OpenMap } from './noteMaps'
import { followLink, sourceLinks } from './sourceLinks'
import { codeBlockFont } from './codeBlocks'
import { noteOutline, type Outline } from './headings'
import { drawTables, focusNote } from './notePlace'
import { passageHighlight, showPassage } from './passage'
import type { HeadingTarget } from '@shared/markdown/headings'
import { wikilinkComplete } from './wikilinkComplete'
import type { NoteAlias } from '@shared/markdown/resolveTarget'
import { WikilinkExtension } from '@shared/markdown/wikilink'
import { getEditorTheme } from './themes'

/**
 * The three markdown view modes, all rendered by CodeMirror:
 *  - `code`    — raw source with syntax highlighting (markers visible).
 *  - `live`    — Obsidian-style hybrid: markers hidden except under the cursor.
 *  - `reading` — fully styled, markers always hidden, read-only.
 */
export type ViewMode = 'code' | 'live' | 'reading'

/** A place to show. `keepFocus` leaves the keyboard where it is. */
export type Reveal = { from: number; to: number; keepFocus?: boolean } | { heading: HeadingTarget }

interface Props {
  initialDoc: string
  notePath?: string
  noteNames: string[]
  /** Other names notes answer to, offered beside `noteNames`. */
  noteAliases?: NoteAlias[]
  /** Receives the editor's current text on every change; debounced internally. */
  onChange: (doc: string) => void
  /** Called when a wikilink pill is clicked, with the link target. */
  onOpenLink?: (target: string) => void
  /** Called when a markdown/URL link is clicked, with the URL. */
  onOpenUrl?: (url: string) => void
  /** Called with a note's path when its link in a list of notes is clicked. */
  onOpenNote?: (path: string) => void
  /** Called to open a map kept in the note. */
  onOpenMap?: OpenMap
  /** The id of the note a link names, or `ghost:…` for none. A new function
   *  means the vault changed, so the cards of kept maps are drawn again. */
  resolveLink?: (target: string) => string
  /** True if a wikilink target resolves to a real note (else it's a "ghost"). */
  linkExists?: (target: string) => boolean
  /** Editor color theme name (e.g. "dark"); switches live. */
  theme: string
  /** Which of the three view modes to render; switches live. */
  mode: ViewMode
  /** Scroll to this character range and highlight it, or put the cursor on this
   *  heading. A new object asks again. */
  revealRange?: Reveal | null
  /** Told the note's headings and the one at the cursor whenever they change. */
  onOutline?: (outline: Outline) => void
  /** Called when `revealRange` names a heading the note does not have. */
  onHeadingMissing?: (heading: string) => void
}

export function Editor({
  initialDoc,
  notePath,
  noteNames,
  noteAliases = [],
  onChange,
  onOpenLink,
  onOpenUrl,
  onOpenNote,
  onOpenMap,
  resolveLink,
  linkExists,
  theme,
  mode,
  revealRange,
  onOutline,
  onHeadingMissing
}: Props) {
  const openFigure = useContext(OpenFigure)
  // Live note list for autocomplete without rebuilding the editor.
  const namesRef = useRef(noteNames)
  namesRef.current = noteNames
  const aliasesRef = useRef(noteAliases)
  aliasesRef.current = noteAliases

  // Report every change; the save policy (delay / ⌘S / switch) lives upstream.
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const onOpenLinkRef = useRef(onOpenLink)
  onOpenLinkRef.current = onOpenLink

  const onOpenUrlRef = useRef(onOpenUrl)
  onOpenUrlRef.current = onOpenUrl

  const onOpenNoteRef = useRef(onOpenNote)
  onOpenNoteRef.current = onOpenNote

  const onOpenMapRef = useRef(onOpenMap)
  onOpenMapRef.current = onOpenMap
  const resolveLinkRef = useRef(resolveLink)
  resolveLinkRef.current = resolveLink

  const linkExistsRef = useRef(linkExists)
  linkExistsRef.current = linkExists

  const onOutlineRef = useRef(onOutline)
  onOutlineRef.current = onOutline

  const onHeadingMissingRef = useRef(onHeadingMissing)
  onHeadingMissingRef.current = onHeadingMissing

  const outline = useMemo(() => noteOutline(
    (next) => onOutlineRef.current?.(next),
    (heading) => onHeadingMissingRef.current?.(heading)
  ), [])

  // Everything that does NOT depend on the view mode. livePreview and the
  // read-only facets live in the mode compartment instead (see below).
  const extensions = useMemo(
    () => [
      history(),
      drawSelection(),
      indentOnInput(),
      // codeLanguages lazy-loads a grammar per fenced-block info string so
      // ```js / ```python / … get real language highlighting.
      markdown({ extensions: [GFM, WikilinkExtension], codeLanguages: languages }),
      codeBlockFont,
      outline,
      passageHighlight,
      autocompletion({ override: [wikilinkComplete(() => namesRef.current, () => aliasesRef.current)] }),
      EditorView.lineWrapping,
      keymap.of([{
        key: 'Alt-Enter',
        run: (view) => followLink(view, (target) => onOpenLinkRef.current?.(target), (url) => onOpenUrlRef.current?.(url))
      }]),
      keymap.of([...defaultKeymap, ...historyKeymap, ...completionKeymap, ...searchKeymap])
    ],
    [outline]
  )

  // The mode extension is reconfigured in place (no remount) when `mode` flips.
  // Refs keep the click handlers stable, so this only rebuilds on a real change.
  const modeExtension = useMemo<Extension>(() => {
    // Help belongs to no vault, so a list or a map there stays an example.
    const preview = (reveal: boolean): Extension => [
      notePath ? noteLists({ path: notePath, live: reveal, openNote: (path) => onOpenNoteRef.current?.(path) }) : [],
      notePath ? noteMaps({
        live: reveal,
        open: (source, text) => onOpenMapRef.current?.(source, text),
        resolve: (target) => resolveLinkRef.current?.(target) ?? target
      }) : [],
      livePreview(
        (target) => onOpenLinkRef.current?.(target),
        (url) => onOpenUrlRef.current?.(url),
        reveal,
        (target) => linkExistsRef.current?.(target) ?? true,
        notePath ? { path: notePath, open: (id, label, occurrence) => openFigure({ path: notePath, id, label, occurrence }) } : undefined
      )
    ]
    switch (mode) {
      case 'code':
        // No live-preview widgets, so links are raw text — make them ⌘-clickable.
        return [
          highlightActiveLine(),
          sourceLinks(
            (target) => onOpenLinkRef.current?.(target),
            (url) => onOpenUrlRef.current?.(url)
          )
        ]
      case 'live':
        return [highlightActiveLine(), preview(true)]
      case 'reading':
        return [preview(false), EditorState.readOnly.of(true), EditorView.editable.of(false), findInReading]
    }
  }, [mode, notePath, openFigure])

  const { containerRef, viewRef } = useCodeMirror({
    initialDoc,
    extensions,
    theme: getEditorTheme(theme),
    mode: modeExtension,
    onDocChange: (doc) => onChangeRef.current(doc)
  })

  useEffect(() => viewRef.current?.dispatch({ effects: refreshMaps.of(null) }), [resolveLink, viewRef])

  // Runs after the view mounts because this effect is registered after useCodeMirror's.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (!revealRange || 'heading' in revealRange) {
      view.dispatch({ effects: showPassage.of(null) })
      if (revealRange) view.plugin(outline)?.goTo(revealRange.heading)
      return
    }
    drawTables(view)
    const len = view.state.doc.length
    const from = Math.max(0, Math.min(revealRange.from, len))
    const to = Math.max(from, Math.min(revealRange.to, len))
    view.dispatch({
      selection: { anchor: from },
      effects: [showPassage.of(from < to ? { from, to } : null), EditorView.scrollIntoView(from, { y: 'center' })]
    })
    if (!revealRange.keepFocus) focusNote(view)
  }, [revealRange, viewRef, outline])

  return <div className={`cm-host cm-mode-${mode}`} ref={containerRef} />
}
