# Working agreement for Nodebook

For every coding agent, whichever vendor. On this machine `AGENTS.md` is a
symlink to this file.

## Product rules

Breaking one of these is expensive to undo.

1. **The editor owns its text.** CodeMirror gets the document once, at mount.
   React listens to it and never feeds text back.
2. **Edit notes by range.** Never parse a note and write the whole file back
   from the parse. Save the exact bytes, atomically.
3. **Files are the truth.** `.nodebook/` can be deleted and rebuilt at any
   time. `.distill/` cannot: treat it as the reader's data.
4. **Evidence stays checkable.** A generated claim keeps a quote verified
   against its source. A model proposes; the reader decides what enters the
   vault.
5. **Every feature fits one plain sentence in Help.** If it does not, move it
   to an advanced setting or drop it. Update `src/renderer/src/help.md` in the
   same change.

## How work runs

- Take one item from `ROADMAP.md`. Give it one branch and one session. When it
  ships, delete it from the roadmap; git keeps the history.
- Do not leave finished work uncommitted on `main`. When you stop, say what is
  uncommitted.
- Commit with the machine's own git identity. Add no co-author or tool
  trailers.

## Delegation

This section binds the session the owner opened. A delegate does its brief and
delegates nothing.

It is the owner's standing request to use subagents when work can run in
parallel or would flood the main context. Small jobs stay inline. A Workflow
run still needs an ask each time.

- **Lead:** the session the owner opened. It scopes, designs, writes briefs,
  reads diffs and makes the final call.
- **Implementation and lookups:** the `engineer` and `scout` agents on Claude,
  Sol on Codex.
- **Review:** a fresh agent that did not write the code. For a contract below
  or a disputed design, use the other vendor: Codex reviews Claude's work and
  Claude reviews Codex's. If the host refuses to send code to the other vendor,
  use a fresh agent of the same vendor and say so.

Always review a change to one of these contracts. Mistakes there are easy to
make and hard to notice.

- the `.distill/<run>/` layout, its checkpoint log and the merge plan
- the saved note format: frontmatter, `[[wikilinks]]`, `key:: value` fields,
  citations and `.map.md`
- `.nbbook` files and saved research folders
- the preload IPC surface and the settings schema
- `help.md`

Renames, golden files and round-trip tests check themselves. Skip review there.

## Gates

    npm run typecheck && npm run lint && npm test   # seconds; run often
    npm run test:e2e        # build + Playwright; allow 300000 ms or more
    npm run eval:distill    # only when distill quality is in question

- Prove a UI change with a Playwright test, not a screenshot. Run one spec
  while iterating and the full suite once at the end. After one build, up to
  three `npx playwright test <specs> --output=<own folder>` groups can run side
  by side. Do not run them beside the unit tests: they compete and time out.
- Whoever wrote the code runs the gates and quotes the final summary lines. The
  lead reads the diff and does not rerun them.
- On macOS, Electron tests need a logged-in GUI session. In a restricted shell,
  ask for GUI access before the first launch. If a launch fails, read
  `electron-*.log` in the test's Playwright output folder.

<!-- hats:core -->
## Engineering core (hats)

This project uses the shared **hats engineering core**. Before substantive
work, read and follow `~/.hats/core/USING.md`; it loads the hard rules
(`GUARDRAILS.md`), the engineering priors (`PRIORS.md`), and the validated
thinking tools. Re-read each session: the core is the source of truth and
its updates propagate here automatically. If `~/.hats` does not resolve,
the core is not linked on this machine (see the hats repo's README).
<!-- /hats:core -->
