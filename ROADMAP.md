# Nodebook roadmap

This page tracks open product and engineering work, in order. For features you can use in this checkout, see the [user guide](src/renderer/src/help.md). For packaged versions, see [GitHub Releases](https://github.com/mrbald/nodebook/releases). When an item ships, delete it here.

## How a reader works today

| Job | What works | What gets in the way |
| --- | --- | --- |
| **Capture** | A page for today, new notes, books and documents, the whole vault, web research. | Nothing outside the app can send a thought to today's page. |
| **Connect** | `[[links]]` to notes and headings that follow a rename, named relationships, properties and aliases from a note's header, notes marked as the same. | A thought about a passage has to be copied into a note by hand. |
| **Find** | Search by word, by meaning and by property, lists of notes that stay current, Ask with citations. | Search opens the note, not the passage. Leaving Ask loses the answer. |
| **Move around** | Quick open, Back and Forward, a list of headings, local map, vault map, themes. | A book with hundreds of notes is a long list in the sidebar. |
| **Understand** | Themes, distilled notes, comparison notes, a suggested outline of a vault or a book. | Figures and table headings from a book import can appear among its topics. |
| **Remember** | Older notes worth another look, a few at a time. | A due note is announced only when no other note is open. |
| **Present** | Reading view, PDF, maps on screen, as pictures and kept in a note. | On paper, a map kept in a note is one line, not a picture. |

## 1. Release and use what is built

- **Release 0.4.0.** Everything since 0.3.0. Done when the packages are published and the owner's real vault opens in the installed app.
- **Two weeks of use.** Runs beside the work below and does not hold it up. Try the shortcuts, a save conflict, the picture dialog and a real printer. Write down what gets in the way, then choose what earns a place here.

## 2. Find, keep and remember

- **Find the passage and return.** A search result opens at the matching passage, and Back returns to the results or to the answer in Ask without asking the model again. Done for matches by word and by meaning. A match in the title alone opens the note. Text that has changed or appears twice is reported, not guessed.
- **Keep a thought from a passage.** Select text in a note, a book or saved research, and write a note of your own that quotes it and links back to it. Done when the quote can still be checked after a restart, a rename and a rebuilt index. The source is not touched.
- **Try a path by hand.** Work through one real process with what exists: a note for each step, `requires::` links, a kept list and an outline. Find what you can do next, follow a requirement to its source, mark a step done, and work out what that opens. Keep a personal case in a private vault and record here only what was hard. Then decide on "What is open now" below.
- **Make Revisit visible.** Mark something worth rereading while you read it, and see that notes are due while another note is open. Done when a marked note returns on its day, and an imported book does not flood the list. No question cards.
- **Capture from another app.** A shortcut opens a small box, and Enter adds a line to today's page. Nodebook must be running with a vault open. Done when the line arrives once, in the right vault, and unsaved text in an open page survives. If the line cannot be saved, the box keeps it.

## 3. Understand a growing collection

- **Clean up book topics.** Keep figure labels, table headings and running heads out of a book's topics. Done when the unwanted ones are gone from the recorded examples, and no real topic, figure or citation is.
- **Browse a large book.** A contents tree to search and fold, beside the map. Done when every note of a book with hundreds of them can be reached, also those without a group, and Back returns to the same place.
- **Combine.** Choose notes confirmed as the same and get a draft of one new note, with each claim, its source and its quote. Conflicting claims stay apart, and a claim that could not be checked says so. Nothing is saved until the reader agrees, and the originals stay as they are. Done when every other citation checks and undo removes only the new note, if it was not edited.
- **Add a new source to a combined note.** See what is new, repeated or in conflict, and accept only what you want. Your own words stay. Start after a combined note has been in real use. Test on a vault with several sources and record its size. [Knowledge across sources](docs/body-of-knowledge.md)

## 4. Show the result

- **Print kept maps.** Reading view, print and PDF show the map with its saved layout, filters and placements, not one line of text. Missing notes are named.
- **Count a list.** Every live list says how many notes match, on screen and on paper. Today only a list cut off at 500 does.

## If the trial asks for it

- **What is open now.** Show the unfinished steps whose requirements are all met, and say what holds up the others. Name circles and links that lead nowhere. Keep personal progress apart from sourced requirements. Build it only if checking by hand proved a burden.

## Not now

Each entry says what would bring it back.

- **Commands for plugins.** Someone has an extension to distribute that cannot be a built-in command.
- **Installing updates by itself.** An Apple Developer signature is available, and installing by hand is a repeated nuisance.
- **Stable group identity and a history of map changes.** Repeated updates of combined notes show the need.
- **Steps with alternatives or conditions.** A real process needs them.
- **Links to a paragraph.** Keeping a thought from a passage leaves a need open.
- **Totals in lists, and a list as a map.** A question comes back that the present views cannot answer.
- **Very large graphs and new layouts.** A measured problem with moving around or speed. [Layout trials](docs/quality-trials.md)
- **Theme names for a vault, links and layouts from a model.** A reader task shows they help. [Automatic map structure](docs/auto-mindmap.md)
- **A chat model inside the app, or another desktop toolkit.** The present design blocks an important reader workflow. [Search and chat](docs/talk-to-docs.md)
