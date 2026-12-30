# Explore the knowledge map

The knowledge map shows links between notes in a vault. Open a note and choose **View → Knowledge Map** to explore its neighbors. Choose **Whole vault map** in the sidebar to find well-connected notes across the vault. A search result's **Show on map** starts at that result.

## Follow a connection

1. Select a note and point to one of its lines. The map shows the relationship and the note at the other end. If two relationships share a line, you can read both names. If the destination is offscreen, look for its name at the edge of the map.
2. Click the line to select its destination. Where lines cross, choose the name you want or press Escape to dismiss the choices. If the destination is outside the map window, the map pans just far enough to show it at the same zoom. **Back to previous note** restores your starting note and view. In the right panel, point to a relationship or focus its linked title to trace it. Click the title or press Enter to follow it.
3. Use **Focus here** to build a local map around the selected note, or **Open ↗** to read it. The local **Depth** controls show one to three steps in either direction. **Expand** adds neighbors around one note.
4. To reduce clutter, hide a relation type in the legend or right-click a note to hide it. **show all** restores them. Vault maps hide source-document hubs by default. Switch **Source** on to include them.

The whole-vault map starts with a limited set ranked by the number of connections. Use **show more** when the panel offers it. A dashed outline indicates a link target that has no note yet. Two files with the same name keep separate nodes. A folder-qualified wikilink can disambiguate its target. [Graph queries and link resolution](../src/main/graph.ts)

## Choose what to keep

| Action | What happens |
| --- | --- |
| Drag, pin or hide a note, or hide a link type | Changes the open map. Closing the map loses the change, unless you keep the map. **Clear placements** resets dragged positions and pins. |
| Choose **Keep this map** | Puts the map into a note as a card with an **Open map** button. The card goes into the open note at the cursor. If no note is open for editing, or the card would not work at the cursor, Nodebook asks for the name of a new one. |
| Choose **Update kept map**, on a map opened from a card | Writes the map as it is now back into that card. The rest of the note stays as it was. |
| Choose a layout | Nodebook remembers the choice across note maps and restarts. **Force** is the initial layout. **Routed (ELK)** shows directed connections in layers. The standalone theme overview has its own arrangement. |
| Choose **+ name** on an outgoing plain link in an editable vault note | Writes a typed field such as `cites:: [[Field notes]]` into the source note. Reindexing updates the map. Staged notes are read-only. |
| Choose **Suggest an outline…** | Shows linked notes as a tree. The notes you tick go into a new `.map.md` file, or into the outline you have open. Nothing you wrote in it changes. |
| Choose **Save picture…** | Saves the whole map as you arranged it, in an SVG or PNG file. This works on note maps, book maps and theme overviews. The notes do not change. |
| Write a file ending in `.map.md` | Keeps your own outline and any explicitly listed edges in a Markdown file. Open it in Nodebook to browse the collapsible outline, or switch to Code to edit it. |

An SVG file stays sharp at any size, and its titles stay text. A PNG file is drawn at twice the size of the map. A very large map gets a smaller PNG, and Nodebook tells you when that happens. The picture uses the theme you have on, keeps hidden notes out, and leaves out some titles where they would cover each other. Its description says how many. In an SVG opened in a browser, point to a dot to read its title. A large **Routed (ELK)** map is drawn as dots, unless you have zoomed in far enough to see its cards. [How a map becomes a picture](../src/renderer/src/graph/noteMapPicture.ts)

A picture is a copy to share. It does not open as a map again. To come back to a map, use **Keep this map**.

## Open a kept map again

A kept map is a `map` code block. Nodebook writes it for you, and you can edit it by hand. Each line is optional and says one thing that differs from a plain map.

````markdown
```map
note: [[Ada Lovelace]]
depth: 2
layout: radial
hide links: cites, links_to
hide notes: [[Charles Babbage]]
hide folders: Archive
place: [[Grace Hopper]] 120, -40
pin: [[Ada Lovelace]] 0, 0
```
````

| Line | What it holds |
| --- | --- |
| `note:` | The note in the middle. Without this line, the map shows the whole vault. |
| `depth:` | 1, 2 or 3 steps from that note. |
| `layout:` | `force`, `tree`, `routed`, `radial`, `groups` or `blocks`. Without this line, it is `force`. |
| `hide links:`, `hide notes:`, `hide folders:` | What you hid. A link type has the name of its field as you wrote it in your notes, such as `cites`. An ordinary link is `links_to`. Put a name with a comma in quotes. |
| `place:`, `pin:` | Where you moved or pinned a note. The numbers are the distance from the middle of the map, to the right and down. |
| `expand:` | The notes you expanded. |
| `source: on`, `related: off` | The **Source** and **Related** switches, where they differ from a plain map. |
| `show: 400` | The most notes to show on a map of the whole vault, after **show more**. |

The card opens the map over your notes as they are now. New notes appear where the layout puts them. The card names a note that is gone, and any line that Nodebook cannot read. The map names a note that it was told to expand but that is not on the map, such as an outline. An update keeps those lines. Links in the block follow a rename. The name of a hidden folder does not. Colours, zoom and the selected note are not kept, because they do not change what the map shows. Opening a map changes no note.

Notes you moved or pinned come back where you put them. With **Radial**, **Groups** and **Blocks**, the others do too, as long as the notes and links are the same. **Force** starts from the picture you had before, so if you changed the depth or hid something on the way, the notes you did not move can settle elsewhere. **Tree** and **Routed (ELK)** can stretch to fit the window, so moved notes can stand differently among the others in a window of another size. Pin the notes whose places matter to you.

If the map cards in the note changed after you opened the map, **Update kept map** changes nothing and tells you. It also changes nothing when the card cannot hold the map, for example because it has two lines about the same thing. Open the card again, or keep the map as a new card. Maps of a distilled book cannot be kept until you merge its notes. [The format of a kept map](../src/shared/noteMap.ts)

## Write your own outline

To keep a particular reading order, start from a suggested outline, or write one in a note and rename it to end in `.map.md`, for example `Fieldwork.map.md`. Choose **View → Code** below it to edit it.

```markdown
# Fieldwork
- [[Field notes]]
  - [[Interview guide]]

## Edges
- [[Field notes]] cites [[Interview guide]]
```

Indentation puts the interview guide under field notes. The last bullet names a connection for this outline. The knowledge map reads relationships from the notes themselves and excludes outline files. [Outline format](../src/renderer/src/map/parseMap.ts)

## How the map stays current

The index stores each note's path and the relations found in its text. Saving a note updates those rows. The map queries a slice of them. It preserves the direction of each relation even when two notes link to one another. A tree layout changes their placement on screen. An outline can show one reading order through a graph with many other paths.

Force layout reuses positions when the same map changes and respects manual placements. Other layouts include **Tree**, **Radial**, **Groups** and **Blocks**. For how Nodebook computes sizes, colors and theme groups, see [Automatic map structure](auto-mindmap.md). For what is stored on disk, see [State ownership](state-and-scopes.md).
