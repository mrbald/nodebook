# Distillery plan

1. Read the whole document when it fits the saved budget, and offer a choice between full reading and sampling when it exceeds the budget.
2. Show the planned steps and percentage of extracted text for each choice, and let the reader change the sample size for this document.
3. Save the approved plan and source snapshot so a paused run resumes at the next unfinished step, including for existing imports.
4. Report achieved coverage, failed steps, and missing page text when distillation finishes and when the reader reopens the distilled notes.
5. Test full reading, evenly spaced sampling, and resume after a change to the global settings.
6. Compare Sol and Astra on identical passages from one Natenberg chapter, scoring ideas, qualifications, citations and relationship direction alongside time and usage. The Flint run was skipped. Investigate smaller models for offline extraction.
7. Let a reader share distilled notes in a file that another reader can open offline, inspect and optionally merge into a vault.
8. Let a reader distill the current vault into a separate graph, review the provider and reading plan, and check cross-note relationships against the original notes or the saved snapshot.

Reading controls, offline sharing and whole-vault distillation are implemented in this checkout. The hosted comparison is complete. The offline Qwen3.5 4B and 9B trials are complete. Both produced readable notes and each missed all fifteen reference relationships in the three test passages. [Reader’s guide](distill-documents.md) · [Trial results](quality-trials.md#natenberg-chapter-passages) · [Compact offline candidates](quality-trials.md#compact-offline-candidates)

## Exchange format, version 1

A `.nbbook` file is a ZIP archive with UTF-8 Markdown and JSON. Version 1 exchanges the result of a completed reading. A recipient can see how it was made without running a model or having the original vault.

| Member | Contents |
| --- | --- |
| `manifest.json` | The format identifier `nodebook.distilled-book`, `version: 1`, a reviewed title, provenance, and SHA-256 checksums for every payload file. |
| `notes/n1.md`, … | Note bodies. The exporter assigns IDs within the file and rewrites internal links to those IDs. Two notes can have the same title. |
| `book.json` | Note IDs, display titles and kinds, typed links, theme membership, and citations with quoted text and page or section references when available. |
| `source.md` | Optional converted source text for reading quotes in context. The export preview makes inclusion explicit. With excerpts alone, the reader sees the quote and its reference. |
| `figures/` | Optional reviewed figures. Each filename is the SHA-256 of the complete exported PNG file, followed by `.png`. The figure list in `book.json` records each placement, label, location in the source and optional caption. |

When source text is included, citation positions count Unicode code points from the start of the exact exported text, with an exclusive end. Recompute them after removing private headers and verify every span against its quote. On import, translate the positions into Nodebook's local representation. A citation with an uncertain span keeps its quote and reference with the uncertainty visible. This uses the exact-quote and text-position concepts from the [W3C Web Annotation Data Model](https://www.w3.org/TR/annotation-model/#text-quote-selector).

### Reading a package without Nodebook

Open it with a ZIP reader. Read `manifest.json` first and check that `format` is `nodebook.distilled-book` and `version` is the number `1`. The `checksums` object maps each other member name to the lowercase SHA-256 digest of its exact bytes. All JSON and Markdown use UTF-8. ZIP member names use the forms in the table above. Nodebook writes fixed ZIP dates and omits ZIP comments.

The following example shows the complete contents of a small `book.json`. Its Markdown body lives in `notes/n1.md`. For an excerpts-only edition, omit `source.md` and omit the citation’s `span`. A note can still carry its exact quote and page reference.

```json
{
  "notes": [{
    "id": "n1", "title": "Tide marks", "kind": "concept",
    "links": [], "members": [],
    "citations": [{"quote": "high water", "where": "Page 2", "span": [2, 12]}]
  }],
  "figures": []
}
```

For this example the source is `🌊 high water`. Its emoji counts as one code point. IDs such as `n1` and `n2` identify notes within the package. A Markdown link uses `[[n2]]`. An entry in `links` uses `{"relation":"part_of","target":"n2"}`. A theme lists member IDs in `members`. The available note kinds are `concept`, `claim`, `entity` and `theme`. A figure placement has `id`, `ext` (always `png` in v1), `label`, `location` and an optional `caption`. Several placements can point to the same `figures/<id>.png`.

In the manifest, `provenance.reading` records `mode` (`full`, `sample` or `null`), `plannedSteps`, `failedSteps`, `plannedCoverage`, `achievedCoverage` and `missingTextPages`. Coverage is a fraction from zero to one. Optional `pdf` holds the page count and the one-based numbers of pages with missing text. `provenance.windowWeight` is the effective size of a reading step in weighted characters. An empty `provenance.stages` array means no model stages were recorded. [Field definitions](../src/shared/bookExchange.ts) · [Archive validation](../src/main/distill/bookArchive.ts)

### What goes into provenance

The manifest records the reading mode, planned steps, planned and achieved coverage, failed steps, missing-text page count, and effective step size in weighted characters. Unknown measurements use `null`. The `stages` array identifies extraction, grouping and theme naming by run attempt. Each recorded stage carries its public provider and model identifier, execution mode and Nodebook and pipeline versions. Chat stages include the prompt-template version, readable template and input budget when identifiable. The theme naming stage records how the group members were chosen. Nodebook records runtime versions or explicit output limits when the adapter supplies them. An unrecognized model is `custom`. Settings that a provider keeps private, such as its default reasoning effort, remain unknown. Historical imports have only the measurements their version recorded. Known stage and template versions resolve to built-in wording. If the stage or template version cannot be identified, the template stays unknown.

A stage’s `template` contains the literal `system` and `user` strings and `repair.assistant` and `repair.user`. A repair sends the same system and original user messages, then the assistant reply prefix and the final user repair instruction. The template’s `sha256` hashes the UTF-8 bytes of the compact JSON array `[system, user, repair.assistant, repair.user]` in that order. Nodebook records that digest when the stage runs. It checks recorded digests and supplied templates against its built-in definitions before displaying or writing the wording. The first use of a template in a package embeds its text. Later stages with the same template may carry `templateSha256` and `templateVersion` as references to that text.

- Extraction version 2 adds instructions to preserve material conditions, exceptions and mechanisms, and to verify the direction of each relationship against its source. Both extraction versions list each source chunk in order, separated by blank lines. A chunk with no heading omits the space, em dash, space and heading slot. Omit the entire focus sentence for general reading. An extraction with a registry appends the blank line, registry instruction and one `- ` line for each title retained within budget. Omit that entire block when no titles fit or have been found.
- Theme naming substitutes the group count and uses one block per group, separated by blank lines, with zero-based indices. A group lists each selected title and, where available, its indented summary. For groups with more than eight members, the current selection uses the medoid and evenly spaced remaining members. The earlier selection used the first eight. These are `medoid-spread` and `first` in `themeSample.selection`. Summary text is collapsed to single spaces, trimmed and capped at 140 UTF-16 code units.
- Both templates leave source chunks, titles, summaries, private focus and retry reply prefixes as slots marked `{{…}}`. Registry titles and theme members shown as one entry in the template repeat for every included item.

The optional `focus` field identifies `general`, `preset` (with the built-in preset ID and wording) or `custom`. Missing focus is unknown. Only an export that explicitly includes the exact custom focus carries its text, and the preview displays that text for review. Re-exporting imported notes requires a fresh choice to share its custom focus.

Build the manifest from an explicit list of allowed fields. Keep account names, locations, hostnames, paths, endpoints, credentials, machine IDs, timestamps, rendered prompts, unapproved custom focus text, model replies, local stage-record files, logs, indexes and checkpoints out of the package. Use generated member names and fixed ZIP metadata. Strip image metadata before hashing the exported bytes. Local run records contain raw filenames and paths, and some source headers affect citation offsets. [Run storage](../src/main/distill/artifact.ts) · [Citation emission](../src/main/distill/emit.ts)

Show the reader exactly which text, quotes, captions and pictures will travel. A page reference means a location in the source document. Personal details can also occur in the visible content, including watermarks or handwritten notes. The reader decides which content to share. Author names and people discussed or pictured in the source document can remain. Source text and figures start unchecked.

### Acceptance check

Open the exported .nbbook file offline in a different, empty vault. The distilled notes should appear in a separate graph with their coverage and provenance available. Verify links across duplicate titles, quote jumps after a non-BMP character, and figures after metadata stripping. Preview a merge into a vault with name collisions. Reject a malformed package, unsupported version, unsafe archive path or checksum mismatch before writing a partial book. Export a fixture seeded with private metadata and inspect the archive headers and payloads for leaks.
