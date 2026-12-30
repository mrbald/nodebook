# Nodebook

Nodebook is a desktop Markdown notebook. Turn a book into linked notes, explore its themes, and jump from a claim to the passage it cites. Your notes stay in a folder you can open in any Markdown editor.

[Download for macOS, Windows or Linux](https://github.com/mrbald/nodebook/releases/latest) · [User guide](src/renderer/src/help.md) · [Connect Codex or Claude Code](#use-codex-or-claude-code) · [Run from source](#run-from-source)

The maps and distillation are in v0.3.0. The screenshots show the development build, which adds web research.

![Option Delta selected on a note map. Hovering over Delta highlights its connections in purple and green.](docs/screenshots/natenberg-note-map.png)

## Explore a map

- **Note map.** Follow links around one note or across the vault. The map above shows Option Delta in Sheldon Natenberg’s *Option Volatility and Pricing*. With semantic search enabled, **Related** suggests connections on a note’s local map.
- **Themes.** Browse groups in a vault or distilled book. The book below has 16 themes and 632 notes. Open a theme to see its notes or subthemes. Select a connection to see which notes link two themes.
- **Layouts.** Force shows a network. Routed (ELK) puts directed links in layers. Tree, Radial, Groups and Blocks arrange the same notes in other ways.
- **Outline.** Keep your own reading order as a collapsible tree in a `.map.md` file. Write it as nested bullets, or let Nodebook suggest one from the links in a vault or a book. [Map guide](docs/mindmap-mode.md)

![Greeks and Spread Risk selected in the theme map, with representative notes and links to other themes.](docs/screenshots/natenberg-themes.png)

## Distill a document or vault

Choose a chat provider in **Settings**, then **File → Distill a Document…** for PDF, EPUB, DOCX, HTML, Markdown or plain text. **Distill vault…** reads your saved notes together. Set a focus and reading budget. You can pause and resume.

Check quotations against their passages. Inspect figures, search their recognized text or ask a vision model to interpret one. **Standalone** shows one reading. **Overlay** shows it alongside your notes. Preview a merge or share a reading as a `.nbbook` file that opens without a model. [Try an essay by James Madison](e2e/fixtures/distill/book-en/federalist-10.md) · [Import and sharing](docs/distill-documents.md)

## Use Codex or Claude Code

**Ask your notes** and both distillation commands can use your existing ChatGPT or Claude account. Install the matching command-line tool and sign in with `codex login` or `claude auth login`. In Nodebook **Settings**, choose **Codex** or **Claude Code** under **Who answers questions**. Or choose **Edit the file**, change the existing `[talk.chat]` section and save.

```toml
[talk.chat]
provider = "codex-cli"  # or "claude-cli"
model = ""
command = ""
```

With these defaults, Nodebook finds the executable and lets the CLI choose the model. Subscription sign-in uses your plan allowance without an API key in Nodebook. [Setup, model overrides and sign-in checks](docs/cli-providers.md)

## Research the web (development build)

Choose **Research a topic…** in an open vault. Follow one path, compare alternatives or explore all branches. Your signed-in Codex CLI finds public sources. A quick reading checks up to five pages. Broad research searches each branch separately and links findings that answer the same question. The preview shows coverage, quotations and gaps. Review the findings before saving the notes and source pages. [Web research guide](src/renderer/src/help.md#research-a-topic-on-the-web)

![Illustrative SQLite research preview. Two findings have quotations and source links. A question about long-running reads remains open.](docs/screenshots/web-research.png)

Example using [SQLite’s guide to isolation](https://www.sqlite.org/isolation.html).

## Write and search

Open a Markdown folder or choose **New vault**. Type `[[` to link another note by name. Follow the link to see its backlinks. Switch between **Code**, **Live preview** and **Reading**.

![A HATS working note in light mode with linked notes, a TOML example and backlinks.](docs/screenshots/thinking-tools-note.png)

Keyword search runs locally. **Search by meaning** downloads a model and runs on your computer. **Ask your notes** sends your question and matching passages to your chat provider and cites its sources. Distillation sends passages, reading focus and draft note text to that provider. You can use a local model for both. Web research sends your topic, scope and public passages to OpenAI. [Search and Ask](docs/talk-to-docs.md) · [Provider setup](docs/cli-providers.md)

## Install

| Platform | Download a file ending in |
| --- | --- |
| macOS 13 or later, Apple silicon | `-arm64.dmg` |
| macOS 13 or later, Intel | `-x64.dmg` |
| Windows | `-setup.exe` or `-portable.exe` |
| Linux, x86-64 | `.AppImage` or `amd64.deb` |

On Mac, open the DMG and drag Nodebook to **Applications**. If macOS blocks the first launch, dismiss the message and choose **System Settings → Privacy & Security → Open Anyway** for a copy you trust. For macOS 12, use v0.1.1. [Apple’s instructions](https://support.apple.com/en-us/102445) · [v0.1.1 download](https://github.com/mrbald/nodebook/releases/tag/v0.1.1)

On Debian or Ubuntu, run `sudo apt install ./nodebook_0.3.0_amd64.deb` in the download folder.

To see whether there is a newer version, choose **Check for Updates…** in the **Nodebook** menu on Mac, or in **Help** on Windows and Linux.

Back up the vault including its hidden folders. They hold staged readings, source captures and merge history. [Backup and recovery](docs/state-and-scopes.md)

## Run from source

Use Node.js 22.13+ in the 22.x series, or Node.js 24 or later. Run these commands in the project folder.

```sh
npm ci
npm run dev
```

<details>
<summary>Build and test commands</summary>

`npm run build` creates a production build. `npm start` opens it.

```sh
npm run lint
npm run typecheck
npm test
```

Install the test browser with `npx playwright install --only-shell chromium`. Run `npx playwright test e2e/command-controls.spec.ts` for the command controls, or `npm run test:e2e` for the full suite in a graphical session.

</details>

[Release procedure](RELEASING.md) · [Roadmap](ROADMAP.md)

## License and support

[AGPL-3.0-or-later](LICENSE) · [Commercial licensing enquiries](https://github.com/mrbald/nodebook/issues) · [Support development](https://www.buymeacoffee.com/gt9gt7cvwmg)

I designed Nodebook and used Anthropic’s Claude and OpenAI Codex to write much of the code.
