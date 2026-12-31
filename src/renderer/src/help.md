# Use Nodebook

A vault is a folder of Markdown notes. You can open the same files in another editor. Notes use CommonMark, with support for task lists, tables and links between notes.

## Create and save a note

1. Choose **File → Open Vault…** and select a folder, or **File → New Vault…** to start one. Use **File → Open Recent** to return to it later.
   In an empty vault, **Add example notes** makes a few linked notes to try things on.
2. Choose **File → New Note**, give the note a name, and start writing. To put it in a particular folder, right-click the folder in the sidebar and choose **New note**.
3. Choose **File → Save**. A dot beside the note marks unsaved edits. By default Nodebook also saves when you switch away or close the window.

**Go → Today** opens a note named after today's date, ready to write in, and makes it if it is not there. The note goes in a folder called `Journal`. To use another folder, change **Journal folder** in **Settings**.

**Settings**, at the bottom of the sidebar, is a form for the common choices, and each change applies at once. All settings are in one text file. **Edit the file** shows it, with some settings that are not in the form. Save the file to apply what you change there. **Back to the form** returns. The form changes only what you choose and keeps the rest of the file, with your comments, as it is. If it says **Change this one in the file**, it could not change that value safely.

In **Settings**, **Save when you stop typing** sets how long Nodebook waits before it saves. It is off at first. Turn off **Save when you leave a note** if you want to choose **Save**, **Discard** or **Cancel** when leaving an edited note. **Cancel** keeps the editor open with your changes.

If another program changes the file while you edit, **Overwrite** replaces its version with yours. If it removes the file, **Restore** writes your version back. Choose **Cancel** to keep editing and decide later.

Right-click a note or folder to rename or delete it. If other notes link to it, Nodebook asks before it renames. **Update** also changes those links, so they still open the same note. **Rename only** leaves the links as they are, and some may stop working. **Cancel** changes nothing. If Nodebook cannot read or change one of the notes, it leaves that note alone and says so. Quoted passages in distilled notes never change, and neither does text in code blocks, apart from the links in a `list` block.

**Move to Trash** sends the saved files to your system Trash, where you can restore them. If the dialog mentions unsaved edits, choosing **Move to Trash** discards those edits.

## Write, read and print Markdown

Use **View** below the note. **Live preview** shows formatting as you write and reveals the Markdown around the cursor. **Code** shows the raw text. **Reading** opens a read-only view.

When a note has two or more headings, the right panel lists them under **Headings**. Select one to go there. The list marks the heading your cursor is under.

**File → Rename Heading…** changes the words of the heading your cursor is under, and can update the links to it. You can also right-click a heading in the **Headings** list. **Rename only** leaves the links as they are. Headings in converted documents cannot be renamed, because quotes are checked against that text.

Try these in a note.

````markdown
# Field notes

- [ ] Check the date
- Record the **result** and its *source*.

| Year | Finding |
| ---: | --- |
| 1815 | Ada Lovelace is born |

> A quotation from the interview.

[Project website](https://example.org)

```python
print("First observation")
```
````

Live preview and Reading show lists, tables and task boxes as they will print. In Live preview, click a task box to tick or clear it. Click in a table, or move into it with the arrow keys, to edit its text. Leave an empty line between a table and a list or quote above it. A wide table scrolls sideways. To put a `|` in a cell, type `\|`.

For a paper copy, choose **File → Print…**. To save the formatted note as a PDF, choose **File → Export PDF…**. The block of properties at the top of a note does not print.

## Link two notes

Create and save a note called `Ada Lovelace`. In a second note, type `[[`, choose **Ada Lovelace** from the suggestions, and save. Click `[[Ada Lovelace]]` to follow the link. Use `[[people/Ada Lovelace]]` if different folders contain the same name. Match the spelling and case. In Code mode, hold Command on macOS or Ctrl on Windows and Linux as you click a link. To use the keyboard, put the cursor in the link and press Option+Enter on macOS or Alt+Enter on Windows and Linux.

If the note does not exist yet, following the link asks whether to create it. The new note goes beside the open note. For a link such as `[[people/Grace Hopper]]`, it goes in the `people` folder of the vault. Reading view does not offer this.

To open a note at one of its headings, add `#` and the heading, as in `[[Ada Lovelace#Early life]]`. Use `[[#Early life]]` for a heading in the same note. Capital letters and Markdown marks such as `**` do not matter. If two headings match, the link goes to the first. If none does, Nodebook says so.

To write about a passage, select it, choose **File → New Note from Selection…** and give the note a name: it opens with the passage as a quote, and **Sources** in the right panel leads back to it.

The right panel shows which notes link here. Give a link a name when the relationship matters. For example, this line in a book note puts its author on the knowledge map.

```
author:: [[Ada Lovelace]]
```

For several notes, put commas between the links: `author:: [[Ada Lovelace]], [[Charles Babbage]]`.

You can also record a plain value such as `status:: draft`. It stays text, even if a note is called `draft`. Put fields in the body of the note, outside code blocks, so Nodebook can index them.

Notes from Obsidian and similar editors often start with a block of properties between two `---` lines. Nodebook reads it too. The first `---` must be the first line of the note.

```
---
aliases: [Ada, Countess of Lovelace]
tags: [history, computing]
born: 1815
friend: "[[Charles Babbage]]"
---
```

Properties show in the right panel and on the note's own map. The whole-vault map leaves out plain values such as dates and tags. No map shows the `revisited` and `revisit` dates, which **Revisit Notes** writes. Nodebook keeps a few names for its own use and does not show them: `kind`, `source`, `cite`, `hash`, `document`, `where`, `quote`, `span`, `chunk` and names that start with `vault-`. A `[[link]]` inside one of them still counts as a link. `aliases` are other names for the note. With this block in `Ada Lovelace`, `[[Countess of Lovelace]]` opens it, and the name appears when you type `[[`. If a note has that exact name, the link opens that note instead. A list can also have one `- item` per line. Nodebook skips more complex properties.

## Find a note or ask a question

Choose **File → Find Note…** to open a note by name. Type part of its file name, one of its aliases or its folder, then press Enter. Before you type, the box lists the notes you opened last. You can also type a command, such as `print`.

**Go → Back** and **Go → Forward** move through the notes you have opened and return you to your place in each. The **‹** and **›** buttons at the top of the sidebar do the same. If you opened a note from a map or from a citation in **Ask your notes**, **Back** returns there first.

To search inside your notes, choose **File → Search Text…**, type a few words from a note, then select a result. The note opens with the matching passage highlighted, or at the top if only its title matched. The highlight goes away when you edit the note, press Escape in it or open something else. If the passage has changed or appears more than once, Nodebook says so and highlights nothing. Use Down and Up to move through results and Enter to open one. The keyboard stays in the results until you select the note. **Show on map** opens the note's neighbours. Clear the search box to see the file tree again.

Search for `status:: active` to list the notes with that property. Search for `status::` to list every note that has a `status`, whatever its value. For a link, keep the brackets: `author:: [[Ada Lovelace]]` lists the notes whose author is that note, even if they use one of its aliases. Leave a space after the two colons. Capital letters do not matter in property names and plain values. In the right panel, select a property name or a plain value to run the same search.

Choose **Keep this list** above the results to put them in a note as a table that stays current. The list goes into the open note at the cursor. If no note is open for editing, or the list would not work at the cursor, Nodebook asks for the name of a new one. You can also write a list yourself:

```list
status:: active
author:: [[Ada Lovelace]]
columns: author, year
sort: year
```

A note must match every line that has two colons. `columns:` adds columns beside the note's name, and `sort:` sets the order. Write `sort: year down` to reverse it. Live preview, Reading, Print and PDF show the notes as a table. To change the list in Live preview, click in the table outside a link. If Nodebook cannot read a line, it shows that line under the table. A long list shows its first 500 notes and says how many there are.

If search misses a file you added in another editor, reopen the vault from **File → Open Recent**. Nodebook checks the folder for changes when it opens. If distillation is running, let it finish first.

For words with a similar meaning, choose **Search by meaning** beneath the box, then **Enable**. The default multilingual model downloads on first use (about 285 MB). It indexes text on your computer. Use the same box to search in another language or for an idea expressed in different words. A sparkle marks a result found by meaning. **Turn off** removes the current vault's semantic index.

For a written answer, choose **Ask your notes**. It finds relevant passages by keyword and, when available, by meaning. It sends your question and those passages to your chat provider. If it finds no passages, it tells you before contacting the provider. Select a citation to read the passage in its note. The last question and answer stay until you ask again, open another vault or quit. An answer still being written continues if you leave, and **Stop** cancels it.

## Return to older notes

**Go → Revisit Notes** shows up to five older notes worth reading again. **Still useful** brings a note back later, and **Not any more** stops it. If you do neither, nothing changes.

Notes that are due come first. After them come notes you have not changed for 30 days, starting with those that most other notes link to. Nodebook never suggests maps, distilled notes or saved research by itself. When a note is due, the start screen says so, and **Notes to revisit** appears below an open note.

**Go → Revisit This Note Later** asks for the open note back, wherever it came from, and tells you the day. If it already has a later day, that day stays.

A note you keep returns after 30 days, and then after twice as long each time, up to ten years. Nodebook writes the dates at the top of the note.

```
---
revisited: 2026-12-30
revisit: 2027-02-28
---
```

You can change or delete both lines yourself. With `revisit: never`, the note stays away. Search for `revisit::` to list your answers.

## Choose where questions and documents go

Choose **Settings** at the bottom of the sidebar and find **Who answers questions**. Ask and text distillation use this provider. The form says where your text goes with each one. If you change from one provider to another, **Model**, **Address** and **Command** start empty again. An API key in the file stays with the provider or address it was for. Semantic search works without a provider. In **Edit the file**, these settings are under `[talk.chat]`, and **Reveal defaults** shows all the settings beside yours. **Reset to defaults** replaces your settings file.

- For a model on your computer, install Ollama and run `ollama pull llama3.2`. Then choose **Ollama** and enter `llama3.2` as the **Model**. The default address is local. If you enter the **Address** of another computer, it receives the requests.
- For an **OpenAI-compatible server**, enter its **Address** and **Model**. If the server needs a key, put it in the environment variable `OPENAI_API_KEY`. The **Anthropic API** needs a key in `ANTHROPIC_API_KEY`. The form never asks for a key. A key that you write in the settings file is stored as plain text.
- **Your own command** receives the prompt on standard input and returns the answer on standard output.
- **Nobody** is the default. Keyword search and local search by meaning remain available.

### Use Codex or Claude Code

For Codex, run `codex login` in a terminal and sign in with ChatGPT. In **Settings**, choose **Codex** under **Who answers questions**. For Claude Code, run `claude auth login`, sign in with your Claude account and choose **Claude Code**.

Leave **Model** and **Command** empty for the defaults. Open a saved note and use **Ask your notes** to ask about a fact it contains. Select the citation to check the passage. Web research uses Codex independently of the provider you select for Ask and distillation. [Setup examples and troubleshooting](https://github.com/mrbald/nodebook/blob/main/docs/cli-providers.md)

## Explore the knowledge map

Choose **Map** beneath an open note to see its links, or **Whole vault map** in the sidebar to start with the most connected notes. Select a dot to see the note's title, excerpt and links in the right panel. Choose **Open ↗** to read it. The **Back to map** button returns you to your place. With the map focused, use arrow keys to move, Space to inspect and Enter to open a note.

To follow a connection, select a note and point to one of its lines. The map highlights the line and names the note at the other end, even if it is offscreen. Click the line or the name to select that note at the same zoom. Where lines cross, choose a destination by name or press Escape to dismiss the choices. **Back to previous note** returns to your starting place. To use the keyboard, Tab to a linked title in the right panel and press Enter.

- Use **Depth** on a local map to show more or fewer steps from the current note. **Expand** follows one selected note's links. A dashed outline marks a link whose note is missing.
- Drag the background to move around. Scroll or use **−** and **+** to zoom. Drag a dot to move it or choose **Pin** to keep it in place. **Fit view** brings the notes back into view. **Clear placements** removes manual positions and pins.
- **Layout** changes the arrangement. Each layout shows fewer titles when the map gets crowded. Point to a note for its title, or zoom in for more detail. **Routed (ELK)** shows the notes as cards when there is room to read them. Nodebook remembers your choice of layout.
- Select a relationship in the legend to hide or show its links. Right-click a dot to hide it. **show all** restores hidden items. On a local vault map, **Related** adds suggested connections based on meaning when semantic search is ready. To record a relationship on an ordinary outgoing link, choose **+ name**. This writes a field into the note.
- On the whole-vault map, choose **Themes** for groups based on your links and any local semantic index. Open a group or **Notes without a theme** to browse its notes. **Back to note map** restores the map. Turn **Source** on to include the source documents of merged notes.
- Choose **Keep this map** to put a map into a note as a card that opens it again as you arranged it.
- Choose **Save picture…** on a map to keep it as an SVG or PNG file. The picture holds the whole map as you arranged it, even the part outside the window. A crowded map leaves out some titles.

**Keep this map** puts the card into the open note at the cursor. If no note is open for editing, or the card would not work at the cursor, Nodebook asks for the name of a new one. Choose **Open map** on the card to see that map over your notes as they are now. After you change it, **Update kept map** writes the change back into the card. You can also write a map yourself:

```map
note: [[Ada Lovelace]]
depth: 2
layout: radial
hide links: cites
hide notes: [[Charles Babbage]]
```

Without `note:`, it is a map of the whole vault. To change the text in Live preview, click the card. The card names any note that is gone and any line that Nodebook cannot read. The notes you moved or pinned come back in their places. In the **Force** layout, the others can stand elsewhere.

To keep your own outline as a map, write it in an ordinary note first. Save the note, then use **Rename** in the sidebar to give it a name ending in `.map.md`. Nodebook opens it as a collapsible tree. Indent bullets to put one item inside another. An optional **Edges** section names relationships. To change the map, choose **View → Code** below it, edit the text, and choose **View → Outline** to see the result. In the tree, Up and Down move between items. Right and Left open and close them.

```
- [[Computing]]
  - [[Analytical Engine]]
  - [[Ada Lovelace]]

## Edges
- [[Ada Lovelace]] studied [[Analytical Engine]]
```

### Suggest an outline

Suggest an outline arranges linked notes as a tree; tick the ones you want and Nodebook adds them to a `.map.md` file.

Choose **View → Suggest an Outline…** with a note open to start from that note. The same command is a button on the whole-vault map and in a book's map. A vault or a book starts from its themes. In an open outline map, choose **Suggest additions…** to see what it is missing.

- Every note starts ticked, except those marked **similar** and all notes under them. A similar note has no link to the note above it. Clear a note to leave it out with everything under it. Tick a note and the notes above it are ticked too.
- Select a note to read its first lines. **Open** closes the suggestion and shows the note. **Back** returns to where you were.
- Pick another note under **Start from** to see a different tree. Your ticks start again.
- With the tree focused, Up and Down move between notes. Right and Left open and close a branch. Space ticks a note. Enter on **more** lists more notes.

Nodebook saves a new outline in the folder of the note you started from, or in the vault's top folder. Adding to an outline changes nothing you wrote in it. You can look at the outline of a book before you merge it, and save one after.

## Research a topic on the web

1. Sign in to Codex CLI on this computer. Open a vault and choose **Research a topic…**. A topic is enough to start. Add a place, date or other detail under **Scope** if it matters to your question.
2. **Use this path** follows the scope you give. **Help me decide** looks for facts that distinguish the alternatives. Each uses up to five pages and two Codex calls. **Cover every path** plans shared questions, then searches and reads each branch separately. A broad run explores up to eight branches, tries up to three pages per branch and uses at most 17 Codex calls.
3. Choose **Start research**. The progress notice names your topic and the branch being researched. Codex receives your topic, scope and captured public passages. This uses your ChatGPT subscription. **Cancel research** stops the current run.
4. Check the coverage count before saving. **Compare by question** shows cited findings from different branches on the same question. The preview names branches that lacked evidence and branches still to explore. It also lists pages that will be saved even though no finding cites them. **Save partial research** keeps the supported findings. **Save and explore branch** opens a fresh request for a missing branch so you can edit its scope and review the cost.

Saved research opens at **Overview** under the vault’s **Research** folder. Broad runs include branch notes and comparison notes for questions with evidence from at least two branches. In a finding, select the quote under **Sources** to jump to the exact passage in the saved page text. Nodebook keeps the original response bytes and retrieval details in the research folder’s hidden `.sources/` directory. Include it when backing up the vault. The pilot reads HTML and plain-text formats. A PDF, a page that requires sign-in or a page that needs JavaScript can leave gaps.

## Distill the open vault

**Whole vault map** shows the links your notes already contain and can group related notes into themes. Choose **Distill vault…** next to it to ask a model for draft notes and factual relations with source quotes. Nodebook prepares a local snapshot of saved Markdown note text and skips hidden files, outline maps, the map cards inside notes, converted source documents and prior vault-distill notes.

Choose a focus and select **Review reading plan**. Check how many notes will be read and which provider will receive passages. **Cancel** stops before any model call. Open the result marked **Vault** under **Distilled notes**. Select a quote under **Sources** to check it in the original note or, if the passage can no longer be verified there, the saved snapshot. Select **Merge notes…** and confirm when you want to add the drafts to your vault. Merge saves the full captured snapshot under `Sources/`, including text outside the reading sample. You can review and merge a finished run without a provider.

## Distill a document into notes

1. Open a vault and choose **File → Distill a Document…**. Select a PDF, EPUB, Word `.docx`, HTML, Markdown or text file. Convert older `.doc` files to `.docx` first.
2. For text, Markdown and HTML, check the encoding preview. If the letters look wrong, choose another encoding. You can leave the focus blank, choose **Arguments**, **Timeline** or **People**, or enter your own. Select **Distill**. The provider receives passages of the converted document and your focus.
3. Check any warnings. For a PDF with missing text, continue with the extracted pages or cancel and use a text or OCR edition. Nodebook reads the full extracted text when it fits your budget. Over budget, compare **Read in full** and **Read sample** by step count and share of extracted text. Change the step count and choose **Update sample** to adjust the sample for this document. **Cancel** stops before any model call. A source containing only preserved figures can be staged without a model call.
4. When the run finishes, read the coverage message. Open its name under **Distilled notes**. Choose **Reading coverage** to see how much extracted text the model read, how many steps failed and the count of pages without usable text. In **Scope → Standalone**, choose a note on the map and press Enter to read it. Under **Sources**, select a quote to see the surrounding passage. Use the back buttons to return. A matching quote tells you where to check the model's interpretation.

**Pause** keeps the approved plan, extracted source and completed steps, even if global reading settings change. Switching to another vault also pauses the run. Open the original vault and choose **Resume** under **Distilled notes** to continue. A second import of the same document creates a separate run.

Choose **View → Themes** when the distilled notes have at least two themes and at least one note clearly belongs to a single theme. Select a theme and choose **Explore** to see its notes. Select a connection count to see which notes connect two themes. Use the path above the map to go back. **View → Note map** shows individual notes. **Scope → Overlay** shows the distilled notes alongside your vault notes. A dotted line between two notes with the same name marks a possible clash to review at merge.

**Export notes…** saves your distilled notes as a `.nbbook` file. You can include source text and figures. For a vault run, including the source shares all captured text, even outside the reading sample. Preview and review everything that will travel before you save. **Open distilled notes…** under **Distilled notes** opens a shared `.nbbook` file without a provider. Inspect the notes, reading coverage and provenance, then choose whether to merge the notes into your vault.

## Inspect a figure

Open a picture in a source, or select **Figures** beside a note that cites its page or section. Use **Actual size** for small labels. Use **Find a figure** to search a long list. Open **Text recognized in figure** to read any text Nodebook found in the image. After merge you can search the vault for a figure's label, caption or locally recognized text, then choose **View figure**.

**Analyze figure** sends the selected image, its label, location, caption and available recognized text to the provider shown. Choose it when you want an interpretation from a model that accepts images. The answer is saved as **AI interpretation** in this app profile. Check numbers and units against the figure itself.

## Merge, undo or recover a document

Choose **Merge notes…** on the note map. The preview lists new notes, identical notes it will skip, and name clashes. A clash gets a new filename. Tick a proposed match only if the notes describe the same thing. This adds a `same_as::` link to the new copy. The map then groups them, and each note's panel shows both sets of sources. Delete that link to separate them again.

Choose **Merge** to add editable notes under `Distilled/` and a converted source under `Sources/`. Open the source note and choose **Open original** to read the original file if it is still at its recorded location.

- To undo a merge, reopen the run and choose **Undo** in the banner. If you dismissed the banner, choose **Undo merge** in the map toolbar. Nodebook removes unchanged files added by the merge. Edited merged files go to the system Trash. A converted source shared by another merged run stays in use. You can reopen the staged notes and merge them again.
- **Discard** beside a run deletes its staged copy. For a paused run this loses its progress. For a merged run the vault copies stay, but you lose **Undo merge**. Include the hidden `.distill/` folder in vault backups to keep staged runs and their undo records. Keep the original documents separately.
- If an older staged text or Markdown source shows damaged characters, choose **Standalone** and open the **Note map**. Open its source document and choose **Locate original…**. Select the original bytes, check the preview and choose **Use reading copy**. This copy is for reading in this app profile. The existing notes, citations and merge still use the historical text. Import the original again for notes based on the corrected text.

## Get a new version

**Check for Updates…** asks GitHub whether there is a newer Nodebook, and can open the page to download it. It is in the **Nodebook** menu on macOS, and in the **Help** menu on Windows and Linux. Nodebook never looks for a new version by itself.

## Keyboard shortcuts

Use Command on macOS and Ctrl on Windows and Linux with each key below.

- **O** opens a vault. **N** creates a note. **K** finds a note or a command.
- **Shift+F** searches the text of your notes.
- **Option+Left** on macOS, or **Alt+Left** on Windows and Linux, goes back. The same with **Right** goes forward.
- **S** saves the open note or settings. **P** opens Print.
- **1** shows Code. **2** shows Live preview. **3** shows Reading.
- **E** switches to Reading or returns from Reading to Live preview.
- In an outline map, **3** shows Outline, **1** and **2** show Code, and **E** switches between them.
- **G** opens the current note's knowledge map. **Comma** opens Preferences.
- **]** indents the current line. **[** moves it back.

Option+Enter on macOS, or Alt+Enter on Windows and Linux, follows the link at the cursor.

In the list of notes, Up and Down move between rows, and Right and Left open and close folders. Enter opens a note.
