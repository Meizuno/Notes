# Notes

<p align="center">
  <img src="preview/demo.gif" alt="Notes demo: the graph, search, a note, and a new note written beside its live preview" width="760"><br>
  <sub>The graph · search · a note · writing one, with the preview scrolling along — ▶ <a href="preview/demo.mp4">full-resolution MP4</a></sub>
</p>

A self-hosted notes vault: a shared workspace where the people allowed in can
read, create, edit and delete notes.

- **`PRIVATE` notes** are visible and editable only to whoever wrote them.
- **Folders** are implicit: notes carry slash-separated paths.
- **Tags and a status** cut across folders: `#ddd`, `#messaging`, and draft,
  ready or archived. The sidebar lists the tags; `#ddd` or `status:draft` in
  the search box filters by them, and a note shows the others that share its
  tags.
- **Browsing** is a force-directed graph or a folder tree, and **search**
  across titles and text from the sidebar (`/`).
- **Writing** is Markdown, with a formatting toolbar and a live preview beside
  it that scrolls with the text.
- **Images** pasted, dropped or chosen with the toolbar's **Image** button are
  uploaded and stored on their own: PNG, JPEG, GIF, WebP or AVIF, up to 10 MB.
  The note says `![alt](/api/files/<id>)`, and whoever may read a note that
  shows an image may open it ([below](#images)).
- **Charts** are drawn from a fenced `chart` block of CSV: line, bar, area,
  pie and scatter ([below](#charts)).
- **Diagrams** are drawn from a fenced `mermaid` block: flowcharts and
  sequence diagrams in Mermaid's syntax, read and drawn by the app itself, in
  its own look ([below](#diagrams)).
- **Footnotes, callouts and math:** `[^1]` sources listed at the end of a
  note, GitHub's and Obsidian's `> [!NOTE]` boxes, and TeX between dollars,
  drawn by KaTeX ([below](#footnotes-callouts-and-math)).
- **Linked from:** under a note, the notes that link to it (`[text](/slug)`,
  by id, by reference or as HTML; not from code), each with the line its link
  is in. ai-chat asks the same through MCP (`list_backlinks`).
- **Visibility** is per note: `PRIVATE`, `PROTECTED` or `PUBLIC`. A note can
  also be shared by link.
- **Public notes** are pre-rendered for search engines.
- **The interface** speaks English, Ukrainian and Czech: the browser's language
  at first, then whichever is picked in the header.
- **A note can be in several languages.** It is written in one and may have
  versions in the others; a reader sees the version in the interface's
  language, and the note as written when there is none — with a "Translate"
  button for whoever may edit. ai-chat can translate through MCP
  (`set_translation`).
- **ai-chat** reads and writes the vault through an MCP endpoint, with a
  personal API token. Its `writing_guide` tool tells the model how to write a
  note the app draws in full: charts, diagrams, footnotes, callouts, math,
  links between notes, folds, tags.
- **MCP without a token:** any agent may read the public notes at `/api/mcp`,
  as anybody may on the site — `list_notes`, `get_note`, `list_tags`,
  `list_backlinks` and `writing_guide`, nothing that writes. So many requests
  per address a minute, and a few calls at a time, so it never takes the
  database from the people signed in.
- **History:** every change to a note, in any of its languages, keeps how it
  read before — who made the change, and through which API token when an
  agent did. Whoever may edit the note sees the list beside its edit and
  delete actions, compares a version with the note as it is now, line by
  line, and restores it; a restore can be undone in its turn. ai-chat changes
  part of a note with `edit_note` (exact replacements, a section, text added
  at the end) instead of sending all of it back, and can undo a change with
  `list_revisions` and `restore_revision`.
- **Links as you type:** `[[` in the editor lists the notes by title, and
  `[[Title#` that note's headings; the choice is written as a plain
  `[Title](/slug)` link, which backlinks, crawlers and MCP already read.
- **A quick switcher:** Ctrl/⌘ K — or Ctrl/⌘ O, which the editor's text
  leaves free, or the header's search button — goes to a note by its title
  (those opened lately first) or by its text, starts a note, and switches the
  theme or the language.
- **Templates:** a new note can start from a starter (meeting notes, a
  decision record, a how-to, a daily log, reading notes) or from any note
  tagged `template`, with `{{date}}`, `{{time}}` and `{{title}}` filled in.
- **A note's own graph:** under a note, the notes it links to and those
  linking to it, as a small force graph.
- **Export:** a note as a Markdown file with YAML front matter, or printed /
  saved as a PDF through a print stylesheet; a folder or the whole vault as
  a zip of Markdown files (`GET /api/export`, signed in).

The note-taking experience is inspired by **[Obsidian](https://obsidian.md)**.
Where Obsidian is a local-first, single-user desktop app, this is a web,
self-hosted, multi-user take on it.

## Charts

A fenced block whose info string is `chart` is drawn as a chart instead of
shown as code. The editor's toolbar has a **Chart** button that starts one.

````md
```chart
type: bar
title: Expenses by month
unit: EUR
Month, Food, Transport
Jan, 120, 40
Feb, 90, 55
Mar, 140, 30
```
````

- **Settings** come first, one `key: value` to a line:
  - `type` (required): `line`, `bar`, `area`, `pie` or `scatter`;
  - `title`: shown above the chart;
  - `unit`: shown on the value axis and after each value;
  - `stacked: true`: piles up a bar or area chart's series.
- **The data** is CSV:
  - the first row names the columns;
  - the first column labels the rows;
  - every other column is a series of numbers, up to six.
- **Numbers** use `.` for decimals. Spaces around cells don't matter, and a
  cell in double quotes may hold commas.
- **A pie** draws its first series only, up to six slices. **A scatter**
  reads its first column as numbers too.
- **A block that can't be drawn** shows what is wrong, above its source.
- **Every chart** has a "Data" toggle that shows its numbers as a table.
  Search engines get that table in a public note's pre-render.

## Diagrams

A fenced block whose info string is `mermaid` is drawn as a diagram instead
of shown as code. The editor's toolbar has a **Diagram** button that starts
one.

````md
```mermaid
flowchart LR
  A[Write] --> B{Good?}
  B -->|yes| C([Publish])
  B -. no .-> A
```
````

- **Two types are drawn,** in Mermaid's syntax:
  - `flowchart` (or `graph`), `TD`, `LR`, `BT` or `RL`: every node shape,
    every kind of link with or without text, chains and `&` groups,
    subgraphs (nested), and `classDef` / `class` / `:::` / `style` for
    fill, stroke, text colour, stroke width and dashes;
  - `sequenceDiagram`: participants and actors, every kind of message,
    activations, notes, `loop` / `alt` / `opt` / `par` / `critical` /
    `break` blocks, `rect` tints, `autonumber` and `title`.
- **Mermaid's other types** (class, state, pie, gantt…) show a "not supported
  yet" box above their source.
- **A block that can't be drawn** says which line is wrong and why, above its
  source.
- **It is not the mermaid library.** The app reads the block and draws the
  SVG itself; dagre only places a flowchart's nodes and routes its links. A
  note's words are always text, and its colours are checked before they are
  used. Without them, a diagram takes the app's colours, in light and dark.
- **Every diagram** has a "Text version" toggle: its links or its messages
  as a list. Search engines get that list in a public note's pre-render.

## Images

An image put into the editor is uploaded (`POST /api/files`, multipart
`file`, a session or a personal API token) and the note shows it by its path,
`![alt](/api/files/<id>)`.

- **What is taken** is decided by the file's bytes, never its name or
  declared type: PNG, JPEG, GIF, WebP or AVIF, at most 10 MB. SVG is refused —
  it can carry script.
- **The same picture** uploaded again by the same person is the same file.
- **Who may open one** is whoever may read a note (or a version of one) that
  shows it — a public note's images are public, a private note's are its
  owner's — and the uploader, before any note uses it. Anybody else gets 404.
- **An upload no note uses** is removed a week after it was uploaded: when the
  server starts, and when its uploader uploads again.
- **Where they live:** in Postgres (`files`, `bytea`), so the database backup
  holds them; there is no volume.
- Notes written before uploads keep their pasted `data:` images, and they
  still show. [Moving them out](#moving-pasted-images-out-of-notes) is a
  script.

## Footnotes, callouts and math

The editor's toolbar has a **Footnote**, a **Callout** and a **Formula**
button for each.

````md
Event sourcing keeps every change.[^fowler] Replaying them rebuilds state.[^1]

[^fowler]: [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html), 2005.
[^1]: A definition goes on over the lines indented under it.

> [!WARNING]
> Back up the database before migrating.

> [!tip]- A title of its own, folded
> Any Markdown in the body: lists, code, a chart.

The sum $\sum_{i=1}^n i$ is

$$
\frac{n(n+1)}{2}
$$
````

- **Footnotes** — `[^1]` or `[^name]`, and `[^1]: text` anywhere — are
  numbered by first reference across the whole note, and listed after its
  last section, outside every fold, each with a way back (↩) to its
  references. A reference to an undefined label stays text; an unused
  definition is still listed. Labels match case aside.
- **Callouts** are GitHub's alerts — `NOTE`, `TIP`, `IMPORTANT`, `WARNING`,
  `CAUTION`, in any case — each in a theme colour with its icon. Obsidian's
  extras work too: words after the marker are the title, `-` folds it and
  `+` makes it foldable but open (a `<details>`). Any other type is drawn as a
  NOTE under its own name. The body is any Markdown, a chart included.
- **Math** is TeX: `$…$` inline, `$$…$$` on lines of its own, or a fenced
  `math` block. A price is not math, by pandoc's rules: the opening `$` is
  not followed by a space, the closing `$` follows no space and comes before
  no digit, and `\$` is a dollar. Never inside code. KaTeX turns it into
  MathML, which the browser draws itself; a formula KaTeX cannot read shows
  its source, marked as an error, and the note goes on.
- **Search engines** get footnotes as a list at the end, a callout as a
  quote with its type in bold, and a formula's TeX as code.

## Stack

- **Server:** Python 3.12, FastAPI, asyncpg (raw SQL), pydantic, structlog.
  - The official MCP SDK serves `/api/mcp`.
  - markdown-it (with mdit-py-plugins' footnotes and `$$` blocks) and nh3 do
    the sanitized pre-render for crawlers.
- **Client:** Vue 3, Vite, TypeScript, [@nuxt/ui](https://ui.nuxt.com) v4
  (through its Vite plugin), Tailwind v4, in the look of the author's other
  apps.
  - marked and DOMPurify render Markdown, and shiki highlights code.
  - d3-force draws the graph, d3-scale and d3-shape draw charts, and dagre
    lays out flowcharts. KaTeX draws math, as MathML. The charts, the
    diagrams, KaTeX and shiki load only with a note that needs them.
- **Database:** PostgreSQL: full-text search for words, and `pg_trgm` for text
  inside words.
- **Sign-in:** Google, limited to an allow-list of e-mails.

The client is built to static files and served by the server, so one image
runs it all. Architecture and conventions are in [CLAUDE.md](CLAUDE.md) and
[server/AGENTS.md](server/AGENTS.md).

## Configuration

Environment variables. The server refuses to start without the required ones.

| Variable | Required | Purpose |
|---|---|---|
| `NOTES_DATABASE_URL` | ✅ | Postgres connection string |
| `NOTES_JWT_SECRET` | ✅ in the image | Signs session tokens (≥ 32 characters). Rotating it signs everyone out. |
| `NOTES_ALLOWED_EMAILS` | ✅ to let anyone in | Comma-separated e-mails that may sign in. Empty lets nobody in. |
| `NOTES_GOOGLE_CLIENT_ID` | – | Google OAuth client |
| `NOTES_GOOGLE_CLIENT_SECRET` | – | Google OAuth client |
| `NOTES_GOOGLE_REDIRECT_URL` | – | e.g. `https://notes.meizuno.com/api/auth/callback`. Must be registered on the client. All three Google variables or none. |
| `NOTES_SITE_URL` | – | Canonical URL for the sitemap, `<link rel="canonical">` and og tags |
| `NOTES_DEV_LOGIN` | – | Development only: a sign-in without Google. Refused in the image. |
| `NOTES_MCP_ANONYMOUS_RATE_LIMIT` | – | Requests to `/api/mcp` without a token, per address per window (default 60). `0` closes MCP to callers without a token. |
| `NOTES_MCP_ANONYMOUS_RATE_WINDOW` | – | That window (default one minute; seconds or ISO 8601, e.g. `PT1M`). |
| `NOTES_MCP_ANONYMOUS_CONCURRENCY` | – | Anonymous tool calls at once, each holding a database connection (default 2 of the pool's 10). |
| `NOTES_TRUST_PROXY` | – | Believe the forwarded headers (Cloudflare's `CF-Connecting-IP` first) when telling callers apart. Defaults to on in the image. |
| `PORT` | – | 8080 in the image |

## Development

Everything runs in containers; the host needs only Docker.

```sh
docker compose -f compose.dev.yaml up -d
docker compose -f compose.dev.yaml exec server python scripts/seed.py   # optional sample notes
```

The client is at http://localhost:5173 and the API at http://localhost:8000.
"Log in" opens the dev sign-in (`dev@example.com`, alice or bob); no Google
credentials are needed. In production it goes straight to Google. Behind code-server, see
[CLAUDE.md](CLAUDE.md#development).

| Task | Command |
|---|---|
| Server gate (ruff, mypy, pytest) | `docker compose -f compose.dev.yaml exec server make verify` |
| Client gate | `docker compose -f compose.dev.yaml exec client sh -c 'pnpm build && pnpm typecheck && pnpm test'` |
| Server logs | `docker compose -f compose.dev.yaml logs -f server` |
| Production image | `docker build -t notes .` |

## Deployment

A push to `main` does four things (see `.github/workflows/deploy.yml`):
1. runs both gates;
2. builds `ghcr.io/meizuno/notes`;
3. pushes it;
4. rolls it out with zero downtime on the stack in the infra repo.

Migrations run when the server starts. `/health` (and `/api/health`) answer
503 while `/tmp/drain` exists, which is what the rollout's pre-stop hook
relies on.

### Moving from the central SSO

Earlier versions signed people in through the central auth service. A note's
owner is still the user id that service gave them. Before anyone signs in to
this version, import those users once, keeping their ids, so every `PRIVATE`
note keeps its owner:

```sh
docker compose exec notes python scripts/import_sso_users.py \
  postgres://…/authentication --dry-run   # check, then run without --dry-run
```

It lists any conflicts, and any `PRIVATE`-note owner still without an account.

### Moving pasted images out of notes

Before uploads, a picture pasted into the editor stayed in the note's text as
a `data:` URI. `scripts/extract_images.py` stores each one as a file of the
note's owner and puts its `/api/files/<id>` path where the URI was — in notes
and in their versions in other languages. It is a dry run unless given
`--apply`, and safe to run again:

```sh
docker compose exec notes python scripts/extract_images.py           # report only
docker compose exec notes python scripts/extract_images.py --apply   # move them
```

It prints each note it would change, with how many images and how many bytes
its text loses, then the totals. It leaves alone what an upload would refuse
(an SVG, a broken URI), a `data:` URI inside code, deleted notes, and every
note's `updated_at`; a note edited while it runs is reported and left for the
next run.

The images move from the notes' text, where they were base64 (a third larger
than the picture) and indexed for search by their characters, into `files` at
their own size: the database ends up smaller. The infrastructure's `pg_dumpall | gzip`
backup stays about the size it was, since base64 and the dump's hex both
compress back to roughly the pictures' bytes.
