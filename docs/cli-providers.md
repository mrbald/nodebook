# Connect Codex or Claude Code

Nodebook can use a CLI (command-line tool) you already use for chat. One app-wide setting selects the provider for **Ask your notes**, **Distill a Document…** and **Distill vault…**. Your computer starts the CLI and the provider processes the request. With subscription sign-in, usage counts toward your plan. Nodebook needs no API key for this setup. [Codex authentication](https://developers.openai.com/codex/auth/) · [Claude subscription use in print mode](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)

## Connect your account

1. Install one CLI and sign in from a terminal. Choose your ChatGPT or Claude subscription account in the browser.

   | CLI | Sign in | Check the login without calling a model |
   | --- | --- | --- |
   | [OpenAI Codex CLI](https://developers.openai.com/codex/cli/) | `codex login` | `codex login status` |
   | [Claude Code](https://code.claude.com/docs/en/quickstart) | `claude auth login` | `claude auth status --text` |

2. Open **Settings** at the bottom of the Nodebook sidebar. Under **Who answers questions**, choose **Codex** or **Claude Code**, and leave **Model** and **Command** empty. The change applies at once. To do the same in the settings file, choose **Edit the file** and change the matching lines in the existing `[talk.chat]` section. Use **one** of these examples. Save with **⌘S** on Mac or **Ctrl+S** on Windows or Linux.

   **Codex**

   ```toml
   [talk.chat]
   provider = "codex-cli"
   model = ""
   command = ""
   ```

   **Claude Code**

   ```toml
   [talk.chat]
   provider = "claude-cli"
   model = ""
   command = ""
   ```

3. Open a vault. Save a note containing “The launch date is 18 April.” Choose **Ask your notes** and ask “What is the launch date?” Select the citation to check the answer against the note. This makes one model request. Keyword search works for this check with semantic search turned off.

## Models, commands and account usage

- Leave `model` empty to let the CLI choose for that run. To pin a model, use an ID your account can run, such as `model = "gpt-6.2-sol"` for Codex or `model = "sonnet"` for Claude Code. Codex ignores its user config for vault distillation and figure analysis, so an explicit model in Nodebook is the way to use the same model across those features.
- Leave `command` empty for the standard `codex` or `claude` executable. If Nodebook cannot find a CLI that works in your terminal, use `command -v codex` or `command -v claude` on macOS or Linux, or `where.exe codex` or `where.exe claude` on Windows. Set `command` to the absolute executable path. Use single quotes around a Windows path in TOML to keep the backslashes literal.
- To switch CLIs, choose the other one in the form, which clears the model and command. In the file, change `provider`, clear `model` and `command` yourself, and save. The next Ask request or new distillation uses the new values.
- The CLI’s active credentials determine billing. For example, if Nodebook inherits `ANTHROPIC_API_KEY`, Claude Code in print mode can use that key for API billing. To use your Claude sign-in, remove the key from Nodebook’s launch environment and relaunch. [Claude Code credential order](https://code.claude.com/docs/en/authentication#authentication-precedence)

## What each feature uses

| Feature | What it sends |
| --- | --- |
| Ask | Your question and matching passages, with note names or relative paths and headings, go to the selected chat provider. Select a citation to inspect the passage. |
| Document or vault distillation | The provider reads source passages and the focus you enter. Later requests may include previously extracted concept names or draft note text. A vault run shows its scope and destination before it starts. |
| Analyze figure | A model with image support receives the selected image and available context such as its caption, location and recognized text. On Windows, select the actual executable if the CLI resolves to a `.cmd` or `.bat` launcher. |
| Research a topic (development build) | Research uses Codex CLI with ChatGPT sign-in and `gpt-6.2-astra`, even if you use Claude or a local model for Ask. Quick research uses up to two calls for discovery and reading. Broad research plans the branches, then searches and reads them separately, with up to 17 calls. The CLI receives your topic, scope and captured public passages. If `codex-cli` is selected, research also uses its `command` override. |

Keyword search and local semantic search work with `provider = "none"`. Enabling semantic search downloads an embedding model. [Search and Ask](talk-to-docs.md) · [Document import](distill-documents.md) · [Web research](../src/renderer/src/help.md#research-a-topic-on-the-web)

## If a request fails

| Symptom | What to check |
| --- | --- |
| Ask still opens Settings | Check **Who answers questions** in **Settings**. In the file, check the provider spelling and save the existing `[talk.chat]` section. Fix any TOML error shown in the editor. |
| Nodebook reports that you are signed out | Run the login check above for the selected CLI. Sign in again if needed. |
| Sign-in works but the model request fails | Clear `model` and retry, or select a model your account can access. Distill checks sign-in before its first model request. The login check alone does not test model access. |
| Ask finds no passages | Save the note first and include a word from it in the question. Nodebook calls the CLI only after it finds evidence. |
| Research still uses the previous Codex executable | Finish or cancel the run, save or discard any preview, then reopen the vault to pick up the new `command` path. |
| A Windows launcher works for Ask but another feature asks for a native CLI | Set `command` to the installed `.exe`. Codex vault distillation, web research and figure analysis use modes that require a native executable. |

## Use your own text command

Set `provider = "cli"` and `command` to the executable. Put any fixed arguments in the TOML array `args`. Nodebook writes the prompt to standard input and reads the answer from standard output. Your command controls where the text goes. The generic provider supports text only.

## Adapter behavior and earlier measurements

Text requests start in a temporary directory outside the vault. Codex uses `exec --json` with a read-only sandbox and returns the completed answer. For vault readings and figures it also starts an ephemeral session with shell tools and web search disabled. Claude Code runs in print mode with tools and slash commands disabled, a replacement system prompt and strict MCP configuration. The adapter reads text deltas and falls back to the final answer when there are no deltas. Cancellation stops the child process. Tests cover recorded CLI output, sign-in checks, streaming, aborts and process failures using local executables. [Adapters](../src/main/rag/cliChat.ts) · [Tests](../src/main/rag/cliChat.test.ts)

Two Claude Code trials informed those defaults. These figures describe the recorded runs.

| Trial | Result |
| --- | --- |
| Claude Code 2.1.233, one short request | Default settings sent 51,216 input tokens. Disabling tools, external MCP configuration and slash commands and replacing the system prompt reduced that to 537. |
| Claude Code 2.1.258, Haiku, one extraction window | Default thinking used 11,410 thinking tokens in 74 seconds (CLI estimate $0.066). A 1,024-token limit used 243 thinking tokens in 10 seconds ($0.010). |
| Same version, 26 pages of a pandas book, eight windows | With thinking enabled, 64 of 70 items had matching evidence in 882 seconds. With thinking off, 50 of 50 had matching evidence in 117 seconds. Each condition ran once. |

The adapter supplies `MAX_THINKING_TOKENS=0` for Claude Code unless Nodebook already has a value in its environment. An earlier short Codex request incurred about 12,000 input tokens of CLI overhead. Both named presets check login status without sending a model prompt. For more recent import measurements, see [Quality trials](quality-trials.md).
