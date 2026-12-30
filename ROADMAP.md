# Nodebook roadmap

This page tracks open product and engineering work, in order. For features you can use in this checkout, see the [user guide](src/renderer/src/help.md). For packaged versions, see [GitHub Releases](https://github.com/mrbald/nodebook/releases). When an item ships, delete it here.

## How a reader works today

| Job | What works | What gets in the way |
| --- | --- | --- |
| **Capture** | New notes, books and documents, the whole vault, web research. | You must name a note and pick a folder before you can write. There is no page for today. |
| **Connect** | `[[links]]` to notes and headings that follow a rename of the note, named relationships, properties and aliases from a note's header, notes marked as the same. | Renaming a heading breaks the links to it. |
| **Find** | Search by word and by meaning, Ask with citations. | You cannot list the notes with `status:: active`. |
| **Move around** | Quick open, Back and Forward, a list of headings, local map, vault map, themes. | The file tree does not follow the arrow keys. |
| **Understand** | Themes, distilled notes, comparison notes. | You cannot get a readable hierarchy without writing it by hand. |
| **Remember** | Nothing yet. | A note you do not open again is forgotten. |
| **Present** | Reading view, PDF, maps on screen. | Reading view shows lists, tables and task boxes as raw Markdown. A map cannot leave the app as a picture. |

## 1. Generate a mind map

Generate a mind map from a vault or a distilled book. A reader can name a central topic or let Nodebook suggest one. Each branch has a readable name and links to the notes behind it. Start with existing links and theme groups, and use local semantic matches when available. Keep cross-links visible when an idea belongs under more than one branch.

*Done when* the reader can expand a preview, follow it to a source note and save it as an editable `.map.md` outline, on a book with several themes and on a vault with sparse links. Generating again keeps the reader's edits. [Current map views](docs/mindmap-mode.md) · [How Nodebook groups notes](docs/auto-mindmap.md)

## 2. Lists from properties

Find notes with `status:: active` or a given relationship by typing it in the search box, and show them as a table with chosen properties as columns. Keep a useful query in a note as a `list` code block, so the list stays current. A rename must update links inside that block.

## 3. Remember

- **Today.** One command opens a page for today, so a thought can be written before it is filed.
- **Revisit.** Bring back up to five older notes at a time: notes that are due first, then ones the reader wrote that many notes link to. *Still useful* doubles the time to the next visit, starting at 30 days. *Not any more* stops it. The answer is stored in the note's own header as `revisited:` and `revisit:` dates, so deleting `.nodebook/` loses nothing. No badges, counts or streaks.

## 4. Show the result

- Reading view renders lists, tables and task boxes.
- Save a map as a picture (PNG or SVG).
- Save a map with its focus, filters and placements, in a format that can restore them after notes change. [Maps and saved outlines](docs/mindmap-mode.md)

## 5. Evidence from several sources

- **Combine books.** Decide how to consolidate citations from matched notes in one file, keep familiar groups stable after an update, and show what changed before a reader accepts it. Test on a vault with several sources and record its size. [Knowledge across sources](docs/body-of-knowledge.md)
- **Paths.** Show what must come first, as a separate view over the evidence. Test prerequisite direction, all-required and any-one groups, conditional steps and cycle detection without a window. Keep personal progress separate from sourced requirements. The first case is getting a first car driving licence in Great Britain: find the next step, follow it to the passage from the responsible authority, and see which alternatives remain open.
- **Commands for plugins.** Distill and web research are the two built-in commands. Use them to decide which operations a plugin needs. [Commands](src/main/distill/commands.ts)

## 6. First use and upkeep

- Introduce links, properties, backlinks and maps in a new vault.
- Give Settings a form for common changes while keeping the TOML editor.
- Update the app from GitHub Releases. Users download new builds by hand today.
- Give the file tree the arrow keys that outline maps have.
- Let a rename change only upper and lower case. macOS and Windows treat both names as the same file, so Nodebook refuses today.
- Keep a merged vault summary's citation working when its source note is renamed. Without a snapshot, it finds the source by its old path.
- Establish a repeatable real-provider quality check beside the offline distill evaluation: how many target concepts appear, and whether the sources support each relationship. [Book import measurements](docs/distill-documents.md) · [Quality trials](docs/quality-trials.md)

## Not now

Each needs evidence before it earns a place above.

- **Very large graphs.** Measure drawing and arranging first. Then consider collapsing groups, skipping off-screen detail, Barnes–Hut, or other community layouts. [Layout trials](docs/quality-trials.md)
- **Model-written theme names, suggested links and a layout by meaning.** Adopt only if readers can find and follow a useful connection with them. [Automatic map structure](docs/auto-mindmap.md)
- **A chat model inside the app.** It needs packaging per platform, a download and model management. Ollama and compatible local endpoints work today. [Search and chat](docs/talk-to-docs.md)
- **Other desktop toolkits.** Follow what teams ship with system webviews, Qt and GPUI, starting with [Discord's Project Phoenix](https://www.youtube.com/watch?v=zgdPbgWaobQ) and its [CTO on GPUI](https://x.com/svishnevskiy/status/2118081920194203799). Nodebook can serve as a benchmark: the same vault in a system webview, from a graph node to a citation, a Cyrillic edit and back with focus kept, comparing accessibility, cold start and memory. [Tauri webviews](https://v2.tauri.app/reference/webview-versions/) If the same interaction stays hard in several toolkits, prototype it ourselves.
- **Non-null assertions in native dialog calls.** Replace them when changing window lifecycle code.
