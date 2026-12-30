/** The folder that **Add example notes** makes in an empty vault. */
export const EXAMPLE_FOLDER = 'Examples'
/** The one that opens first. */
export const FIRST_EXAMPLE = 'Start here'

/** Small notes to try links, properties, backlinks and maps on, by name. */
export const EXAMPLE_NOTES: Record<string, string> = {
  [FIRST_EXAMPLE]: `# Start here

These notes show how Nodebook connects what you write. Change anything you like. When you are done, right-click the \`Examples\` folder in the sidebar and choose **Delete**. It goes to your system Trash.

1. **Follow a link.** Click [[Ada Lovelace]]. To come back, choose **‹** at the top of the sidebar.
2. **See what links to a note.** Open [[Charles Babbage]]. The right panel lists the notes that link to it.
3. **Find notes by a property.** \`Ada Lovelace\` starts with a block of properties. In the right panel, select \`person\` to find every note with that type.
4. **See the connections.** Open [[Analytical Engine]] and choose **Map** below the note.
5. **Read an outline.** Open [[Computing.map]]. It is a list of links, shown as a tree.
6. **Link two notes yourself.** Type \`[[\` in any note and choose a name.
7. **Keep a list.** The table below finds every person here, and stays current. Click in it to see how it is written.

\`\`\`list
type:: person
columns: born, worked with
sort: born
\`\`\`

**Help** explains each of these in more detail.
`,
  'Ada Lovelace': `---
type: person
born: 1815
aliases: [Ada]
---
# Ada Lovelace

In 1843, Ada Lovelace published a translation of an article about the [[Analytical Engine]]. The notes that she added were longer than the article. One of them shows, step by step, how the machine could calculate Bernoulli numbers.

worked with:: [[Charles Babbage]]
`,
  'Charles Babbage': `---
type: person
born: 1791
---
# Charles Babbage

Charles Babbage wanted machines to calculate and print tables without human mistakes. The [[Analytical Engine]] was never finished.
`,
  'Analytical Engine': `---
type: machine
---
# Analytical Engine

A design for a general calculating machine. Its *store* held numbers, its *mill* did the arithmetic, and punched cards told it what to do.

designed by:: [[Charles Babbage]]
`,
  'Computing.map': `# Computing

- People
  - [[Ada Lovelace]]
  - [[Charles Babbage]]
- Machines
  - [[Analytical Engine]]

## Edges

- [[Ada Lovelace]] wrote about [[Analytical Engine]]
- [[Charles Babbage]] designed [[Analytical Engine]]
`
}
