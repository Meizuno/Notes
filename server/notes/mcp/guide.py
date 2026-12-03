"""What an agent is told about writing a note, beyond plain Markdown.

The client draws more than CommonMark — charts, folds, links that become
backlinks — and a model that does not know so writes plain text. Two ways
in, because clients differ in what they pass to their model:

- INSTRUCTIONS, the server's `instructions` at initialize: short, for a
  client that adds them to its prompt.
- WRITING_GUIDE, the `writing_guide` tool's answer: whole, for any client —
  ai-chat passes tools to its model but not instructions.

Keep it in step with what the client renders: client/src/lib/chart-spec.ts
(the chart block), lib/mermaid-spec.ts (the diagram block, and
shared/diagrams.py, which reads it for crawlers), lib/footnotes.ts,
lib/callouts.ts (and shared/callouts.py's CALLOUT_TYPES, which a test holds
to it), lib/math-spec.ts (and shared/formulas.py), lib/highlight.ts (the
languages), lib/sanitize.ts (the HTML), lib/markdown-source.ts (folds),
vault/links.py (what counts as a link to a note), and files/models.py (an
uploaded image's path).
"""

from typing import Final

INSTRUCTIONS: Final = (
    "Notes is a Markdown vault: notes in folders, with tags, a status and "
    "versions in other languages. A note's content is CommonMark + GitHub "
    "Flavored Markdown, and the app draws more on top: ```chart blocks (line, "
    "bar, area, pie, scatter charts from CSV), ```mermaid diagrams (flowchart "
    "and sequenceDiagram, in Mermaid's syntax), footnotes ([^1] … [^1]: "
    "source) listed at the end, callouts (> [!NOTE], [!TIP], [!IMPORTANT], "
    "[!WARNING], [!CAUTION]), math in TeX ($…$, $$…$$), links between notes "
    "as [text](/slug) that show as backlinks on the note linked to, headings "
    "that fold, task lists and tables. Call writing_guide before writing a "
    "note with anything beyond plain text: it has the syntax and the limits. "
    "To change part of a note, use edit_note rather than sending the whole "
    "content back with update_note. Every change keeps the state it replaced: "
    "list_revisions and restore_revision undo a bad one. Without an API token "
    "the vault is read-only and shows only its public notes: list_notes, "
    "get_note, list_tags, list_backlinks and writing_guide."
)

WRITING_GUIDE: Final = """\
# Writing a note in Notes

A note's content is Markdown: CommonMark + GitHub Flavored Markdown. The title
is a field of its own: start the content with the first paragraph or a `##`
section, not with `# Title` (a first heading that repeats the title is hidden).

## Structure
- Sections are `##`, then `###`. A note with 3 or more of them gets an
  outline beside it ("On this page").
- Every heading folds. End a heading line with `<!-- collapsed -->` to fold
  its section by default: `## Long log <!-- collapsed -->`.
- A heading's anchor is its text in lower case, punctuation dropped, spaces as
  `-`: `## Event Sourcing` is `#event-sourcing`.

## Links
- To another note: `[text](/slug)`, or a section of it: `[text](/slug#anchor)`.
  Take the slug from list_notes or get_note. Such a link makes this note show
  under the other one as "Linked from" (list_backlinks) — link related notes
  to each other rather than repeating them.
- Outside: an ordinary link, `[text](https://...)`.
- Links inside code spans or code blocks are text, not links.

## Lists, tasks, quotes, tables
- `- item`, `1. item`, nested by indenting.
- Tasks: `- [ ] to do` and `- [x] done`; whoever may edit can tick them.
- Quotes: `> text`. Tables: GitHub tables, `|:--|:--:|--:|` aligns columns.

## Code
A fenced block with a language is highlighted: typescript (ts), javascript
(js), tsx, jsx, vue, python (py), bash (sh, shell), json, yaml (yml), html,
css, scss, sql, markdown (md), diff, go, rust (rs), dockerfile, ini, toml.
Any other language, or none, is shown plain. Every block gets a copy button.

## Charts
A fenced block whose info string is `chart` is drawn as a chart:

```chart
type: bar
title: Expenses by month
unit: EUR
stacked: true
Month, Food, Transport
Jan, 120, 40
Feb, 90, 55
```

- Settings first, one `key: value` per line:
  - `type` (required): `line`, `bar`, `area`, `pie` or `scatter`;
  - `title`: shown above the chart;
  - `unit`: on the value axis and after every value;
  - `stacked: true`: bar and area only — negative values stack below zero.
- Then CSV: the first row names the columns; the first column labels the
  rows; every other column is a series. `.` for decimals; a cell with a comma
  in double quotes: `"Kyiv, Ukraine"`.
- At most 6 series. `pie` draws the first series only, at most 6 slices, none
  negative. `scatter` needs a number in the first column.
- A chart can sit in a list item or a quote. Under every chart the reader can
  open its data as a table.
- A block that breaks a rule is shown with an error instead: keep to these.

## Diagrams
A fenced block whose info string is `mermaid` is drawn as a diagram, in
Mermaid's syntax. Two types are drawn: `flowchart` (or `graph`) and
`sequenceDiagram`.

```mermaid
flowchart LR
  A[Write] --> B{Good?}
  B -->|yes| C([Publish])
  B -. no .-> A
```

- Flowchart: the first line is `flowchart TD` (or `TB`, `BT`, `LR`, `RL`).
  - Nodes: `id`, `id[box]`, `id(rounded)`, `id([stadium])`, `id[[subroutine]]`,
    `id[(database)]`, `id((circle))`, `id(((double circle)))`, `id>flag]`,
    `id{decision}`, `id{{hexagon}}`, `id[/lean/]`, `id[\\lean\\]`,
    `id[/trapezoid\\]`, `id[\\trapezoid/]`. Text with brackets or quotes in it
    goes in double quotes: `id["f(x)"]`; `<br>` breaks a line.
  - Links: `-->`, `---` (no head), `-.->`, `-.-` (dotted), `==>`, `===`
    (thick), `--o`, `--x`, `<-->`, `o--o`, `x--x`. Text on a link:
    `A -->|text| B` or `A -- text --> B`. Chains: `A --> B --> C`; groups:
    `A & B --> C`.
  - `subgraph id [Title]` … `end` draws a box around the nodes named inside
    it; subgraphs nest, and a link may point at one by its id.
  - Colours: `classDef warn fill:#fde68a,stroke:#d97706,color:#78350f`, then
    `class A,B warn` or `A:::warn`; `style A fill:#e0f2fe`. Only fill, stroke,
    color, stroke-width and stroke-dasharray, as hex, rgb(), hsl() or a colour
    name. Without them nodes take the app's colours, which suit both modes.
- Sequence: the first line is `sequenceDiagram`.
  - `participant A as Alice`, `actor B as Bob` — or just use names in messages.
  - Messages: `A->>B: text` (arrow), `A-->>B: text` (dotted), `A->B` and
    `A-->B` (no head), `A-xB` (cross), `A-)B` (async), `A<<->>B` (both ways).
    `A->>+B: call` activates B and `B-->>-A: reply` deactivates it again (or
    `activate B` / `deactivate B`).
  - `Note left of A: …`, `Note right of A: …`, `Note over A,B: …`.
  - Blocks, each closed by `end`: `loop …`, `alt …` / `else …`, `opt …`,
    `par …` / `and …`, `critical …` / `option …`, `break …`, and
    `rect rgb(…)` for a tinted background.
  - `autonumber` numbers the messages; `title …` names the diagram.
- A line starting `%%` is a comment. Statements end at a new line or a `;`.
- Mermaid's other types (classDiagram, stateDiagram, pie, gantt, …) are shown
  as "not supported yet", with their source: use a chart, a table or a list
  for those instead. A block with a mistake is shown with an error that names
  its line. Under every diagram the reader can open its links or messages as
  a list, and search engines get that list.

## Footnotes
For sources and asides that would break a sentence: a reference `[^1]` (or
`[^name]`) where it belongs, and its text anywhere in the note, usually at the
end:

```md
Event sourcing keeps every change as an event.[^fowler] Replays rebuild state.[^2]

[^fowler]: [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html), 2005.
[^2]: Its text goes on over the lines
    indented under it.

    A second paragraph is indented too.
```

- The app numbers footnotes 1, 2, 3… in the order they are first referred
  to, whatever their labels, and lists them under the note's last section,
  each with a way back to its references. Refer to one as often as needed.
- Put a note's sources in footnotes rather than in a hand-made "Sources"
  list: each claim then points at its source.
- A reference to a label that is never defined stays as text; a definition
  nothing refers to is still listed. Labels have no spaces.
- Links in a footnote are ordinary links: `[text](/slug)` there makes a
  backlink too.

## Callouts
A quote that opens with a type marker is drawn as a coloured box with an
icon — for what the reader must not miss, not for decoration:

```md
> [!WARNING]
> Back up the database before migrating.

> [!tip] A title of its own
> Any Markdown goes in the body: lists, code, a chart.

> [!note]- Folded until opened
> `-` after the marker folds it; `+` makes it foldable but open.
```

- The types: `[!NOTE]` (background worth knowing), `[!TIP]` (a better way),
  `[!IMPORTANT]` (key to the goal), `[!WARNING]` (needs attention now),
  `[!CAUTION]` (a risk or a mistake to avoid). Any case. Words after the
  marker replace the type's name as the title.
- Any other type, `[!question]` say, is drawn as a NOTE under its own name.
- Every line of the callout starts with `>`; a blank line without `>` ends
  it. A callout can sit in a list item or inside another quote.
- One or two in a note: a note made of callouts has none that stands out.

## Math
TeX, drawn by KaTeX. Inline: `$E = mc^2$`. Display, on lines of its own —
or in a fenced block whose info string is `math`:

```md
$$
\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}
$$
```

- Prices stay text: the opening `$` must not be followed by a space, and the
  closing `$` must not follow a space or come before a digit — "it costs $5
  and $10" is not math. A dollar that must never open a formula is `\\$`.
- Math is never read inside code spans or code blocks.
- KaTeX's syntax: `\\frac`, `\\sqrt`, `^`/`_`, `\\sum`, `\\int`, matrices
  (`\\begin{pmatrix}`), `\\text{…}`, `\\color{red}{…}`, and the like. Links
  (`\\href`, `\\url`) are not drawn. A formula KaTeX cannot read shows its
  source, marked as an error with the reason, and the rest of the note
  draws as usual.
- Search engines get a formula's TeX as code.

## HTML
Allowed: `<details><summary>…</summary>…</details>` (a section that opens on
click), `<kbd>`, `<mark>`, `<sub>`, `<sup>`, `<abbr title="…">`. Scripts,
styles, iframes and forms are removed.

## Images
- An image on the web: `![alt](https://...)`.
- An image pasted, dropped or chosen in the app is uploaded and stored on its
  own; the note shows it as `![alt](/api/files/<id>)`. Keep such a line as it
  is when you edit a note, and copy it into another note to show the same
  picture there: whoever may read a note may see the pictures it shows.
- Never write an image as a `data:` URI: it puts the whole picture into the
  note's text.

## Tags, status, folder, visibility, language
- `tags`: what the note is about, across folders — lower case, no `#`:
  `["ddd", "messaging"]`. Prefer tags the vault already has (list_tags).
- `status`: `draft`, `ready` or `archived` — or none.
- `folder`: a slash path, `Programming/Rust`; folders exist by being used.
- `visibility`: `PROTECTED` (anyone signed in, the default), `PRIVATE` (you
  only) or `PUBLIC` (anyone with the link, and search engines).
- `language`: the language the note is written in (`en`, `uk` or `cs`). A
  version in another language is set_translation's, not a new note.
- A note tagged `template` is a template for new notes (list_notes with
  `#template` lists them): the app fills in `{{date}}` and `{{title}}` and
  carries its folder and tags over, without `template`.

## Finding notes
list_notes' `query`: words in any order (a word also finds the words it
begins), `"a quoted phrase"`, `#tag` and `status:draft` as filters.

## Changing a note
- For anything short of a rewrite, use edit_note: it sends only the change,
  and cannot drop the parts of the note you did not mean to touch.
  - `edits`: exact replacements, `{old_text, new_text}`, made in order. Each
    old_text must occur exactly once: copy it from get_note, white space and
    line breaks included, with enough around it to be unique. If one matches
    0 or several times nothing is changed, and the error says which.
  - `section` with `replace_section`: everything under a heading rewritten,
    the heading kept. `section` is the heading's text or its anchor.
  - `append`: text added at the end of `section`, or of the note — a log, a
    journal. A list item after a list item continues the list.
- get_note with `section` reads one section; update_note's `content` replaces
  the whole text, for a rewrite.
- History: every change keeps the state it replaced, attributed to whoever
  made it and to your API token. list_revisions lists a note's, get_revision
  reads one, restore_revision puts it back — and can be undone in its turn.
"""
