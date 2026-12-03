# AGENTS.md — the Python server

Rules for working in `server/`. They are enforced by `ruff check notes scripts
tests` (clean), `mypy notes scripts tests` (strict, clean) and `pytest -W error`
(warnings are failures). Violations break the build.

This server replaced a Nuxt 4 / Nitro one. While the rewrite was under way the
rule was that anything a client or ai-chat could see had to match the Nuxt app
exactly — paths, JSON shapes and key order, status codes, the NDJSON stream,
timestamps spelled as `Date.toISOString()` — and that rule outlives the Nuxt
code: **a client-visible change is a change to the client and to ai-chat as
well.** `git log` has the Nuxt server for a question about why something is
shaped the way it is.

---

## Project at a glance

Python 3.12+, FastAPI, asyncpg, Postgres (with `pg_trgm`). The schema is plain
SQL in `migrations/`, applied on boot. No ORM, no Redis, no background workers.
The shape is the owner's Forma project's, module for module.

A **modular monolith** sliced into modules, each flat — no `domain/` /
`application/` / `infrastructure/` folders. The dependency rule is encoded **by
file**, not by directory.

```
<module>/
├── models.py        ── entities, value objects, the rules about them (framework-free)
├── ports.py         ── every Protocol this module owns (framework-free)
├── exceptions.py    ── DomainError / ApplicationError subclasses
├── repositories.py  ── the port impls: the SQL, and the row → entity mapping
├── use_cases/       ── one file per use case; Command DTO + UseCase together
└── api/             ── FastAPI routes, DI providers, request/response schemas
    ├── __init__.py  ── EMPTY (importing a schema must not import every route)
    ├── router.py    ── the aggregator main.py imports
    ├── dependencies.py
    ├── schemas.py
    └── routes/
```

Modules:

| module | what it owns | endpoints |
|---|---|---|
| `vault/` | the Note: visibility, slugs, the graph, backlinks | `GET\|POST /api/notes`, `GET\|PUT\|DELETE /api/notes/{key}`, `GET /api/notes/{key}/backlinks`, `GET /api/notes/tree`, `GET /api/graph`, `GET /api/export` |
| `auth/` | sign-in (Google, dev), sessions, the allow-list | `/api/auth/google`, `/callback`, `/me`, `/refresh`, `/logout`, `/config`, `/dev` |
| `token/` | personal API tokens for ai-chat | `GET\|POST /api/tokens`, `DELETE /api/tokens/{id}` |
| `files/` | images uploaded into notes | `POST /api/files`, `GET /api/files/{id}` |
| `prompts/` | ai-chat's "Notes overview" prompt | `GET /api/prompts/notes` |
| `mcp/` | the MCP server for ai-chat | `/api/mcp` (Streamable HTTP) |
| `shared/` | config, pool, migrations, logging, errors, the app factory, pages | `/health`, `/api/health`, `/robots.txt`, `/sitemap.xml`, the SPA |

Files outside the list above, each one idea too long for `models.py`:

| file | what it is |
|---|---|
| `vault/slugs.py` | title → slug, a port of `@sindresorhus/slugify` 3.0.0 |
| `vault/transliteration.py` | its character table — GENERATED, see the file's header |
| `vault/graph.py` | the vault as a folder-tree graph |
| `vault/links.py` | what counts as a link to a note, and the words around one |
| `auth/google.py` | the outbound Google OAuth adapter (not a repository) |
| `auth/use_cases/admit.py` | the allow-list door both sign-ins go through |
| `mcp/tools.py`, `mcp/server.py` | the tools, and the SDK server that publishes them |
| `shared/text.py` | where JavaScript's string semantics are part of the contract |
| `shared/api/seo.py`, `shared/api/spa.py` | the head and pre-render for crawlers; the page rules |
| `shared/charts.py` | a `chart` fence, read by the client's rules, for the pre-render's table |
| `shared/diagrams.py` | a `mermaid` fence, read by the client's rules, for the pre-render's list of links or messages |
| `vault/sections.py` | a note's sections as the client finds them, for MCP to read, replace or add to |
| `vault/export.py` | the zip of Markdown files `GET /api/export` streams: front matter, paths, the stdlib zip |
| `shared/callouts.py` | a `> [!TYPE]` callout's marker and the client's types, for the pre-render's label and the snippets |
| `shared/formulas.py` | `$…$` math by the client's (pandoc's) rules, for the pre-render's code |

---

## The Dependency Rule (non-negotiable)

**Source-code dependencies point inward.**

- `models.py` imports nothing else from the module but its `exceptions.py` and
  `shared/` helpers that are pure (`shared/text.py`).
- `ports.py` imports only `models.py`.
- `repositories.py` imports `ports.py`, `models.py`, `exceptions.py`, `shared/`.
  **Only the composition root imports FROM `repositories.py`** — the
  `api/dependencies.py` providers, `mcp/api/endpoint.py`, and the scripts.
- `use_cases/*.py` import `ports.py`, `models.py`, `exceptions.py` and shared
  ports. They **never** import `repositories.py` or `api/`.
- `api/*` orchestrates: use cases, its own schemas, DI providers.

Cross-module imports are one-way and explicit:

- `prompts/` reads notes through the vault's **port** and use cases.
- `files/` asks the vault's **port** who may read a file
  (`NoteRepository.file_reach`): the visibility rule stays in vault/.
- `mcp/tools.py` builds every tool from a vault **use case** — a tool cannot
  do anything the HTTP API would refuse, for the same reason and in the same
  code.
- The gate (`auth/api/security.py`) accepts an API token without auth/
  importing token/: `auth/ports.py` declares `ApiTokenResolver`, speaking
  primitives, `token/repositories.py` implements it, and
  `shared/api/dependencies.py` bridges them. Use the same asymmetric pattern
  for the next one.

**Hard forbidden:**
- ❌ Importing `repositories.py` from `models.py`, `ports.py` or `use_cases/`
- ❌ SQL, Pydantic or HTTP types in `models.py` or `ports.py`
- ❌ Returning a driver `Record` from a repository — map it to an entity there
- ❌ `datetime.now()` / `secrets.*` in a use case — inject `Clock` / `RandomTokens`
- ❌ Mutable module-level state (app-scoped objects live on `app.state`)
- ❌ `try/except` in routes — let exceptions reach `shared/api/errors.py`. The
  one exception is the Google callback, which turns a failure into a redirect
  because the person arrived by navigation.
- ❌ `# noqa` / `# type: ignore` without an inline reason

---

## The visibility rule lives once

```
anonymous → PUBLIC only
a user    → PUBLIC + PROTECTED + their OWN PRIVATE notes
by link   → also any is_shared note — single reads by URL only
soft-deleted notes are nobody's
```

It is written in exactly one place: `visible_to()` in
`vault/repositories.py`, the WHERE builder every statement in that file is
built from. HTTP, MCP and the prompts all read through `NoteRepository`, so a
new caller cannot forget it. Listings and every write use the tier scope; only
`find(..., by_link=True)` (the note page, `GET /api/notes/{key}`) adds the
shared escape — a shared note is readable by whoever holds its URL, never
listed, never editable by a stranger.

The folder filter stops at a path boundary (`folder = X OR folder LIKE 'X/%'`);
the Nuxt app's bare prefix took "Programming2" with "Programming".

**Search** (`search_match`, one rule for the sidebar, MCP `list_notes` and the
prompts) is by words, for an agent that sends a few keywords:

- `vault/models.py parse_search` splits the query into terms: words, and
  `"quoted phrases"`. A word is letters and digits and finds the words it
  begins ("kube" → "Kubernetes"). A phrase, or a term with other characters
  in it (`user_id`, `node.js`), must also appear as written.
- Every term is required, in any order, in the title or the text. The words
  go through `search_vector` (migration 000003: `simple` config, a prefix
  tsquery built by Postgres's own parser, so a query and a note agree on what
  a word is). Exact terms are then checked with ILIKE on what the index left.
- Only when that finds nothing does it look for the terms inside words, by
  ILIKE through the trigram indexes ("netes" → "Kubernetes").
- Order: every term in the title, then some, then none; newest within each.
  Counting, ranking and the page are one statement, and only the page's notes
  are read in full.
- The vector leaves out pasted data-URI images and stops at 200 000
  characters: a tsvector over 1 MB would refuse the save. The fallback still
  finds a word past that point.

`FakeNoteRepository` in `tests/fakes.py` carries the same rule in Python, so a
use-case test cannot pass against behaviour production does not have.

### Tags and status

`notes.tags` (text[], GIN) and `notes.status` (draft, ready, archived or
null), migration 000005; the note's, whatever version is read.

- A tag is kept as `models.tag_of` leaves it: no #, lower-cased, inner spaces
  as - ("#Domain Driven" is `domain-driven`), letters of any language, digits
  and - _ / . +. At most 20 a note.
- A search's `#tag` and `status:draft` words are filters, not words
  (`models.search_filters`); a quoted "#include" is text. Tags are ANDed.
- `GET /api/tags` counts tags over what the viewer may see;
  `GET /api/notes/{key}/related` lists visible notes sharing a tag, the most
  in common first. MCP: tags and status on create/update/get/list, and
  `list_tags`.

### Languages

A note is written in one language (`notes.language`: en, uk or cs — the
interface's, `models.LANGUAGES`) and may have versions in the others
(`note_translations`, migration 000004). Folder, visibility, sharing, the
slug and the place in the graph are the note's; a version is only a title,
description and text.

- **Which version a reader gets** is decided in the repository: the one in
  the language asked for when there is one, the note as written when not.
  Over HTTP the language is `?lang=`, else the interface's `locale` cookie
  (`vault/api/dependencies.get_language`). MCP passes it explicitly
  (`get_note`'s `language`).
- **Pages for crawlers** use `?lang=` only, never the cookie: a page must be
  the same for every visitor who asks for it. Each version names the others
  with `hreflang`.
- **Writing a version** (`PUT|DELETE /api/notes/{key}/translations/{lang}`,
  MCP `set_translation` / `delete_translation`) needs the same scope as
  editing the note. A version in the note's own language is refused
  (`language_taken`), and so is moving the note onto a language it has a
  version in.
- **Search** matches any version, and lists each note in the reader's
  language. A note created without a language gets the one its text looks
  like (`guess_language`); the migration applied the same rule to the notes
  it found.

---

## The database

Production is the database Prisma made, and it must keep working untouched.

- `000001_notes.up.sql` is a **baseline**: exactly the schema the six Prisma
  migrations left (column order included), written idempotently — `IF NOT
  EXISTS` everywhere, the enum in a `DO` block. On production it changes
  nothing; `tests/shared/test_migrations.py` replays the Prisma migrations
  (`tests/fixtures/prisma/`) and proves it. Its down migration refuses.
- `_prisma_migrations` is left alone. The runner is Forma's, with
  golang-migrate's `schema_migrations` and an advisory lock.
- `notes` is `timestamp(3) without time zone` holding UTC. Every write says
  `now() AT TIME ZONE 'UTC'` explicitly, and every update — soft deletes
  included — sets `updated_at` (Prisma did that in its client).
- `notes.user_id` holds the central SSO's user ids. `users.id` is TEXT so that
  `scripts/import_sso_users.py` can bring those users across under the same
  ids; there is deliberately no foreign key from notes to users.

---

## Sign-in

The app's own, ported from Forma's `auth/`, Google only:

- An HS256 access JWT (15 min) and an opaque refresh token stored hashed, with
  rotation, a 20-second reuse grace for concurrent tabs, family revocation on
  replay, and logout revoking the family.
- **Cookies are `notes_access` and `notes_refresh`**, HttpOnly, SameSite=Lax,
  host-only, path `/`. Never `access_token` / `refresh_token`: the SSO still
  sets those on `.meizuno.com`, and a dict of cookies keeps the last of two
  with one name.
- The session renews **in passing**: any request that finds a lapsed access
  token and a live refresh cookie rotates it there. The new pair is written by
  `SessionCookieWriter` as the response head goes out, so it works for JSON,
  the NDJSON stream, redirects, pages and MCP alike. A dependency never writes
  cookies itself — it calls `remember()` / `forget()`.
- **The allow-list** (`NOTES_ALLOWED_EMAILS`) is asked at every door, before
  anything is written, at every renewal, and on every API-token use. Empty
  means nobody.
- `NOTES_DEV_LOGIN=true` enables `GET /api/auth/dev?email=` (the allow-list
  still applies). The server refuses to start with it and `CLIENT_DIR` set.
- **There is no sign-in page.** Signing in is a navigation to
  `/api/auth/google?return=<local path>` (`sign_in_location()`), straight to
  Google and back to that path. `/login` survives only as a redirect there,
  for old links. A failed sign-in lands on `/?auth_error=<code>`, never back
  into the sign-in: an address off the allow-list would loop through Google's
  account picker.

The gate has three dependencies: `get_viewer` (public reads), `get_user_id`
(401 without a session), `get_caller` (an API token or a session — MCP and the
prompts only). /api/mcp has its own, `get_mcp_caller` (mcp/api/endpoint.py):
the same door, which also answers a caller who presents nothing (None,
anonymous), on a connection it borrows and gives back before the call is
answered — see "MCP and the pool" below.
Only for nothing presented — a token that is not valid, or a session that has
ended, is 401, so a revoked token never quietly turns into a stranger. The note writes take `get_viewer` and call `signed_in()` in the
route so the body is validated before the session, as the Nuxt handlers did.

---

## The contract, where it is subtle

- **Errors** render Nitro's body — `{"error", "url", "statusCode",
  "statusMessage", "message", "data"?}` — plus Forma's `code`. Validation
  failures are `400 "Validation Error"` with the issues in `data`.
- **Timestamps** are `shared/text.iso()`: `2026-05-22T12:00:00.260Z`.
- **Lengths and trims** count as JavaScript did (`js_length`, `trim`): zod's
  `.max(300)` counted UTF-16 units.
- **`GET /api/notes`** streams NDJSON: a meta line, then the items.
- **MCP** tool names, descriptions and input schemas are the Node server's,
  zod-to-json-schema spelling included; results are compact JSON text. The
  changes made on purpose: `list_notes` searches by words (see Search above),
  says so in its description, and its `snippet` is up to three excerpts; a
  note's versions in other languages (see Languages) add `language` to
  get_note, create_note and update_note, and two tools, `set_translation` and
  `delete_translation`; and `list_backlinks` (see Backlinks below) is new.
- **More MCP, added since** (see History below): `edit_note`, `get_note`'s
  `section`, and `list_revisions`, `get_revision`, `restore_revision`;
  update_note's description now points at edit_note.
- **What a model is told about writing a note** is `mcp/guide.py`: the
  server's `instructions` at initialize (short, for a client that gives them
  to its model) and the `writing_guide` tool (whole, for any client — ai-chat
  passes tools, not instructions). It states the chart syntax, the mermaid
  diagrams, footnotes, callouts, math, folds, links between notes and the
  HTML allowed; keep it in step with the client, which draws them (a test
  holds the chart types, settings and series limit to shared/charts.py, the
  diagram types to shared/diagrams.py's `MERMAID_KEYWORDS` — which another
  holds to the client's list — the callout types to shared/callouts.py's
  `CALLOUT_TYPES`, held to the client's the same way, and the languages and
  statuses to vault/models.py).
- **A snippet and an excerpt** (`make_snippet`, `make_excerpts`) are cut
  from the note's text without the markers a reader never sees: a callout's
  `[!TYPE]`, the `$$` around a formula, a footnote's `[^label]` and
  `[^label]:` (`models.readable`).
- Slugs are fixed at creation and come from `vault/slugs.py`, which must keep
  giving `tests/vault/slug_cases.json`'s answers.
- **MCP without a token** (anonymous, `user_id` None): `tools/list` and
  `tools/call` offer only `ANONYMOUS_TOOLS` (mcp/tools.py) — the reading
  tools, through the same use cases, so the visibility rule makes it PUBLIC
  only; a write is refused as needing a token. The endpoint counts each
  anonymous request against its address (`shared/api/ratelimit.py`,
  `TokenBucketLimiter` on `app.state.mcp_limiter`; 429 with Retry-After),
  and their tool calls take turns for `NOTES_MCP_ANONYMOUS_CONCURRENCY` of
  the pool's connections, answering "busy" after ten seconds' wait. The tool
  metric's `caller` label is `user` or `anonymous`.
- **MCP and the pool: one connection per call.** An MCP call is answered
  while its response is being sent, and a `yield` dependency gives its
  connection back only after that. So /api/mcp takes nothing from
  `Depends(get_connection)`: `get_mcp_caller` borrows a connection to see who
  is calling and returns it, and the tool takes its own (`vault_opener`).
  Through the usual providers a call held two, and ten calls at once
  deadlocked the pool of ten until its timeout. A test holds it
  (`TestOneConnectionPerCall`).

### Backlinks

`GET /api/notes/{key}/backlinks` answers `[{id, slug, title, folder, context,
link}]`: the notes that link to this one, by title (case aside), each titled
in the reader's language. `context` is the line or sentence the link is in,
as plain text, at most about 160 characters, the link's own words kept;
`link` is where those words are in it, `[start, end)` in UTF-16 code units,
for the client to mark. The note itself is resolved as `GET /{key}` resolves
it, by link, so it is 404 exactly when that is. The notes listed are in the
tier scope, so a shared note is never listed. MCP `list_backlinks` (`{id}` →
`{items: [{id, title, folder, context}]}`) keeps the tier scope throughout.

- **A link** is a root-absolute path to the note, as the client's `linkKind`
  reads one: `/<slug>`, `/<uuid>` (any case) or the old `/notes/<key>`,
  ending where the key does (`#`, `?`, `)`, `>`, a quote, white space), so
  `/ddd` is not `/ddd-overview`. It may be inline (`[t](/slug)`), by
  reference (`[ref]: /slug`, its use shown) or HTML (`<a href="/slug">`).
  Any version of a note counts, and so does a link in a footnote's text or
  a callout. A note's links to itself do not, and nor does a link in a
  fenced block, a code span or an HTML comment. An indented
  code block is not read as code: four spaces in are as often a nested list.
- **Found at read time, in two steps.** Migration 000006's GIN index on
  `note_link_keys(content)`, over `notes` and `note_translations`, gives the
  few texts whose links point at the note's slug or id
  (`repositories.links_to`). `vault/links.py` then reads those precisely,
  for code and for where a path ends, which the index cannot see. The
  trigram indexes cannot do the first step: they see words, not the `](/`
  before one, and a hub's slug ("rust") is a word in much of the vault.
  There is no links table, so there is nothing to keep in step on every
  save and translation. Postgres keeps the index, and building it was the
  backfill. On ~2000 notes the p50 is about 1.5 ms, and a hub with ~40
  linking notes takes about 30 ms.

### History

Migration 000007, `note_revisions`. Every write to a note keeps the state it
replaces, so one bad save — an agent's update_note over the whole text — can
be undone.

- **Where.** In the repository's three writes (`update`, `save_translation`,
  `delete_translation`), in one transaction: the note's row is taken first
  (`SELECT … FOR UPDATE`), then one statement writes and keeps the state it
  replaced — `prior` in its CTE, which sees the row as it was before. Every
  write path is a use case over those three: the editor's PUTs, MCP's
  update_note, set_translation, delete_translation and edit_note, and a
  restore. `FakeNoteRepository` keeps the same rules.
- **When.** Only when something the state holds changed. Folding a section is
  no change: the note view saves a fold as a `<!-- collapsed -->` marker,
  and the comparison leaves the markers out (`models.unfolded`, `_UNFOLDED`).
  A new translation replaces nothing and keeps nothing; a deleted one is kept.
- **What.** Title, description and text; for the note as written also its
  folder, tags, status, visibility, sharing and language. Who made the
  change (`author_id`, the users table's name for it) and how: through an
  API token, by its name (`token_name`, from `get_principal`), or in the app
  (null). A session's MCP call counts as the app.
- **How much.** The newest 100 states per version, the oldest going first
  once the version's history passes 20 million characters — but never fewer
  than the newest 10 (`models.REVISIONS_*`): a note with pasted images is
  megabytes a state. A revision goes with its note's row; a soft-deleted
  note keeps its history, as out of reach as the note.
- **Who.** Only whoever may edit the note: the tier scope, never by link —
  an old state may hold what was taken out on purpose, and a PUBLIC note's
  readers must not see it. A note out of that reach is 404, as PUT answers.
- **Restore** writes the state back through UpdateNote or SaveTranslation, so
  the state it replaces is kept and the restore can be undone. It brings
  back the text and the filing (title, description, text, folder, tags,
  status), never who may read the note (visibility, sharing) nor its
  language: an old text must not publish a note made private since.

HTTP, all behind a session (401) and the edit scope (404):

- `GET /api/notes/{key}/revisions[?lang=]` → `[{id, language, original,
  created_at, author, yours, via, token, title, size}]`, newest first.
  `?lang=` names the version — the note as written when it is the note's own
  language or absent, else its version in it (a deleted one included). Never
  the cookie: a history is asked for by version. 400 for another language.
- `GET /api/notes/{key}/revisions/{id}` → the row plus `description, content,
  folder, tags, status, visibility, is_shared` (the last five null in a
  translation's). 404 `not_found` when it is not this note's.
- `POST /api/notes/{key}/revisions/{id}/restore` → the note in that version,
  as PUT answers it.

MCP (`mcp/tools.py`), as the same use cases:

- `edit_note {id, language?, edits?: [{old_text, new_text}], section?,
  replace_section?, append?, title?}` → `{id, language, title, updated_at}`.
  The edits are made in order, each to the text the last left; an old_text
  must occur exactly once (overlapping matches count), else nothing is
  written and the error names the edit and how often it matched. Then the
  section's body is replaced, or `append` goes at the end of the section —
  after its subsections — or of the note; a list item after a list item, or
  a row after a table row, continues it, anything else is a block of its
  own. One write, through UpdateNote or SaveTranslation (`EditNoteUseCase`).
- `get_note {…, section}` answers `{id, slug, title, language, updated_at,
  section: {heading, anchor, content}}` — never under `content`, so it
  cannot be sent back to update_note as the whole text.
- A section is found as the client finds one (`vault/sections.py`):
  markdown-source.ts's headings, markdown.ts's anchors (`-1`, `-2` for
  repeats), by anchor, the heading's words in any case, or its line. Up to
  the next heading of its level or higher. A name that is no section, or
  several, lists the anchors there are.
- `list_revisions {id, language?}` → `{items: [{id, created_at, author, via,
  token, language, title, size}]}`; `get_revision {id, revision}` → that plus
  `description, content, folder, tags, status, visibility`;
  `restore_revision {id, revision}` → `{id, language, title, updated_at}`.
- Every MCP write is attributed to the caller's token. The tool histogram
  labels a call by the tool's name (`server.TOOL_NAMES`), the new ones too.

### Files (images)

`POST /api/files` (multipart `file`; a session or an API token) answers
`{id, url, markdown, mime, size, width, height}`; `GET /api/files/{id}` serves
the bytes. Migration 000008: the `files` table (`bytea`, one row per owner and
sha256 — the same bytes again are the same file) and `note_file_ids(content)`,
a GIN-indexed function over `notes` and `note_translations`.

- **What is taken** is `files/models.py`'s `image_from`: PNG, JPEG, GIF, WebP
  or AVIF by the magic bytes, at most 10 MiB (413 `file_too_large`, else 415
  `unsupported_image`). The name and Content-Type are never asked; SVG is
  refused.
- **A note names a file** by the root-absolute path `/api/files/<uuid>`,
  anywhere in its text — code too (`referenced_files`, the SQL function's
  rule). No table of references: the index is kept by Postgres on every write,
  whatever writes, as for backlinks.
- **Who may read a file** is decided by the notes: `NoteRepository.file_reach`
  asks, through `visible_to` with the by-link scope a note's page has,
  whether the viewer may read a note (or a version of one) that names it, and
  whether a PUBLIC one does. The uploader may always read their own. Anybody
  else is 404, as for a file that is not there.
- **Headers:** the sniffed type, `nosniff`, `Content-Security-Policy:
  default-src 'none'; sandbox`, `Content-Disposition: inline`, the sha256 as
  ETag (`If-None-Match` → 304, after the access check), a year's cache —
  `public` only when a PUBLIC note names it and the request is anonymous (a
  signed-in answer may carry a renewed session's cookie), else `private`.
- **The sweep** removes uploads that no live note, version or state in a
  note's history names (000009 indexes the history too: a restore would bring
  the link back), a week
  (`ORPHAN_GRACE`) after their last upload: at boot, and on each upload for
  the uploader's own. It probes the index once with every stale id (`&&`); a
  correlated `EXISTS` per file was planned as a scan of the vault.
- **Crawlers:** the pre-render writes an uploaded image at
  `NOTES_SITE_URL`, and the first image a preview could fetch is the page's
  `og:image` in place of the site's.
- **Snippets and excerpts** leave pictures out (`models.without_pictures`):
  `![…](…)` and data: URIs are no words to show.
- `scripts/extract_images.py` moves old pasted `data:` images into files (see
  its docstring; a dry run unless `--apply`).

---

## Tests

| under | what it proves | against |
|---|---|---|
| `tests/<module>/test_*.py` | the rules hold | nothing — pure functions |
| `tests/<module>/use_cases/` | a use case decides correctly | the fakes |
| `tests/<module>/api/`, `repositories/`, `shared/`, `mcp/`, `scripts/` | it works end to end, and the SQL means what it says | Postgres |

**A new fake goes in `tests/contracts/test_ports.py`.** It compares every
implementation of every port against the port's methods and parameter names.

Database tests need `TEST_DATABASE_URL` (the dev stack makes `notes_test`);
without it they skip. They truncate what they use, so never point it at a
database you care about. `make_client(**env)` in `tests/conftest.py` builds the
whole app with any environment on top of a working default.

---

## Mandatory patterns

- **Use cases as classes**: one file per use case,
  `<module>/use_cases/<verb>_<noun>.py`, holding `<Verb><Noun>Command` (a
  frozen dataclass) and `<Verb><Noun>UseCase` with one `async def execute`.
  Constructor injection; no `Depends()` inside.
- **Dependency providers are `async def`**, even the ones that only build an
  object: FastAPI runs a sync dependency in a worker thread.
- **Repositories**: Protocol in `ports.py`, implementation in
  `repositories.py`, methods in domain language; detect "0 rows" with
  `RETURNING` and a `None` check. Values always go as `$n` parameters — the
  only text spliced into SQL is constant column lists and the WHERE builder's
  own fragments (hence the S608 per-file ignore).
- **Errors**: `DomainError` / `ApplicationError` in `shared/exceptions.py`,
  each subclass setting `code`, `status` and `status_message`.
- **Settings**: all in `shared/config.py`, prefix `NOTES_` (plus the bare
  `PORT`, `CLIENT_DIR`, `RUN_MIGRATIONS` the image sets).
  `_refuse_a_broken_environment` lists every problem at once; a setting that
  can be wrong belongs there.
- **No module-level `app`**: the entrypoint is `create_app --factory`.

---

## Commands

| Task | Command |
|---|---|
| Install | `pip install -e ".[dev]"` |
| All gates | `make verify` |
| Tests (warnings are errors) | `TEST_DATABASE_URL=… pytest -W error` |
| Lint / types | `ruff check notes scripts tests` / `mypy notes scripts tests` |
| Run locally | `uvicorn notes.shared.api.main:create_app --factory --reload` |
| Seed (dev only) | `NOTES_DATABASE_URL=… python scripts/seed.py` |
| Import SSO users (cut-over) | `NOTES_DATABASE_URL=… python scripts/import_sso_users.py <sso url> [--dry-run]` |
| Move pasted images into files | `NOTES_DATABASE_URL=… python scripts/extract_images.py [--apply]` |

## Before calling a task done

1. ✅ No layer violations — `use_cases/` imports no `repositories.py` or `api/`
2. ✅ Every note read or write goes through `NoteRepository` and so through `visible_to`
3. ✅ `ruff check notes scripts tests` → "All checks passed!"
4. ✅ `mypy notes scripts tests` → "Success: no issues found"
5. ✅ `pytest -W error` → green
6. ✅ No `datetime.now()` outside `SystemClock`; no `try/except` in a route
7. ✅ Any client-visible shape checked against the client and ai-chat
