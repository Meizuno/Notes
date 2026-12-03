# CLAUDE.md

Instructions for AI agents working in this repository.

**Notes** is a self-hosted, multi-user Markdown vault in the spirit of Obsidian:
- notes are grouped into implicit folders and browsable as a force-directed
  graph or a folder tree;
- each note has a visibility tier, `PRIVATE`, `PROTECTED` or `PUBLIC`;
- notes can be shared by link;
- public notes are pre-rendered for search engines;
- there is an MCP endpoint for ai-chat.

The project has the same shape as the owner's other apps (Forma, English): a
**Python server** and a **Vue client**, shipped as one image.

```
server/   Python 3.12 · FastAPI · asyncpg (raw SQL) · pydantic · structlog
          the API, the pages (SPA + SEO pre-render), sign-in, MCP
client/   Vue 3 · Vite · TypeScript · @nuxt/ui v4 (Vite plugin) · Tailwind v4
          the whole interface, built to static files the server serves
Dockerfile        client build → server deps → one runtime image (port 8080)
compose.dev.yaml  Postgres + server (--reload) + Vite, for development
```

## The server

**[server/AGENTS.md](server/AGENTS.md) is binding.** Read it before touching
`server/`. It covers:
- the dependency rule: models → ports → use cases → adapters/api;
- the visibility rule, which lives in exactly one place;
- the database and migrations;
- sign-in and API tokens;
- the subtle parts of the HTTP contract;
- tests and commands.

In short:

- Modules are `shared`, `auth`, `token`, `vault` (notes), `files` (images
  uploaded into notes), `mcp` and `prompts`.
  Each has models, ports, repositories, use_cases and `api/`, as in Forma.
- **Who may read what is decided once,** in `vault/repositories.py`
  (`visible_to`). HTTP, MCP and the prompt endpoint all go through it. Never
  write a second filter.
- Migrations are plain SQL in `server/migrations/`, applied at boot.
  `000001_notes` is the idempotent baseline of the old Prisma schema: production
  data predates this server.
- **A note has a language and may have versions in others**
  (`note_translations`). Which version a reader gets is the repository's
  decision, from `?lang=` or the `locale` cookie; see server/AGENTS.md,
  "Languages".
- **An image is a file of its own** (`files/`, migration 000008), at
  `/api/files/<id>`. Whoever may read a note naming it may read it — asked of
  the vault (`NoteRepository.file_reach`, through `visible_to`), never decided
  by the file. A note's text keeps the path base-free.
- Sign-in is the app's own: Google only, limited to `NOTES_ALLOWED_EMAILS`.
  ai-chat uses personal API tokens (`notes_pat_…`) as `Authorization: Bearer`.
  **MCP also answers a caller with no credentials at all**, as anonymous:
  PUBLIC notes, reading tools only (`ANONYMOUS_TOOLS`), rate-limited per
  address and a few calls at a time. A token that is not valid is still 401.
- **Every write to a note keeps the state it replaced** (`note_revisions`,
  migration 000007), inside the repository's writes, so no path can skip it;
  only whoever may edit the note may read it. See server/AGENTS.md, "History".

## The client

- `pages/` are thin. They compose components and call composables.
- `components/` render and emit. They hold no `fetch` and no business logic.
- `composables/use*.ts` hold the stateful logic (`useAuth`, `useNoteEditor`,
  `useVault`, …), one concern each.
- **`lib/api.ts` is the only place that talks to the server.** `lib/http.ts`
  does the 401 → one refresh → retry. `lib/types.ts` mirrors the server's JSON;
  change both sides together.
- **Markdown is rendered only through `lib/markdown.ts`.** It runs marked, then
  the sanitizer, then `lib/prose.ts`. Notes are untrusted user content: never
  put note text into `v-html` any other way, and never loosen `lib/sanitize.ts`
  without a test for what it lets through.
- **Charts and diagrams are the app's own drawing.** A ```chart block is
  `lib/chart-spec.ts` + `lib/chart.ts`; a ```mermaid block is
  `lib/mermaid-spec.ts` + `lib/mermaid.ts`, with dagre for a flowchart's
  layout only — there is no mermaid library. Each builds SVG through the DOM,
  every word from the note as text, its look from `PROSE` and the theme's
  variables, and loads only for a note that has one (`useChart`,
  `useMermaid`). The server reads the same blocks for crawlers
  (`shared/charts.py`, `shared/diagrams.py`): change both sides together.
- **Images are uploaded, never inlined:** paste, drop and the Image button go
  through `useImageUpload` (a placeholder in the text until the server
  answers). `useImagePaste` still folds an old note's `data:` images into
  short placeholders while it is edited.
- **Footnotes, callouts and math** are marked extensions:
  `lib/footnotes.ts` (numbered once per note at lexing, so a slice — a fold,
  a preview block — draws the note's numbers; the list is
  `renderFootnotes`, after the last section), `lib/callouts.ts` (and
  `CALLOUT_TYPES`, which `shared/callouts.py` mirrors) and
  `lib/math-spec.ts` (pandoc's `$` rules; KaTeX's MathML is `lib/math.ts`,
  loaded by `useMath` only for a note with math). A footnote's ids come from
  a per-render scope, stamped with the render's nonce and set after the
  sanitizer (`FOOTNOTE_ATTR`, `FOOTNOTE_ID` in `lib/sanitize.ts`). The
  server reads them for crawlers in `shared/api/seo.py`
  (`shared/callouts.py`, `shared/formulas.py`).
- **Every word of the interface goes through `lib/i18n.ts`:** `t("key")`,
  `plural("key", n)` for a counted noun, `formatInstant` for a date. The
  catalogues are `locales/en.ts` (the shape), `uk.ts` and `cs.ts` (typed
  against it, so a missing key does not compile). The language is a `locale`
  cookie, chosen in the header. Add a string to all three.
- Use Nuxt UI components and Tailwind classes. There is no Nuxt here: no
  `useFetch`, `useState`, auto-imported `$fetch`, or `#app`.
- **The look is the family's, Forma's, in a muted violet, with quieter corners,
  on paper.** That means Nunito, stone neutrals, warm paper `.surface` cards
  over a quiet wash, text a step off black (and off white in dark mode), and
  `font-black` titles. Bright colour is kept for little: links lean towards
  the text, chips are grey with a coloured icon, primary buttons are tints.
  That is the default, "calm" palette: the reader can switch to "classic"
  in the header (`lib/palette.ts` sets `html[data-palette]`). A colour
  that differs between palettes is a custom property `main.css` defines per
  palette (or a rule per palette there), never a class chosen in Vue — so new
  UI that uses the theme's tokens follows every palette for free.
  Corners come from four radius tokens in `main.css` (`--radius-card`, `-box`,
  `-control`, `-chip`), used as `rounded-(--radius-card)` so Nuxt UI's class
  merging replaces its own. The theme lives in two places: the `ui:` block in
  `vite.config.ts` and the top of `assets/main.css`. Markdown's look is the
  `PROSE` table in `lib/prose.ts`. Reuse these; don't add one-off colours.
- **A diff is text too.** The history panel compares a note's old state with
  the current one through `lib/diff.ts` and builds it with text
  interpolation; old states are as untrusted as the note.
- `index.html` carries the markers the server's SEO module rewrites:
  `<!--notes:head-->…<!--/notes:head-->` and `<!--notes:app-->`. Keep them.
- **Name icons in `.vue` files.** The icon bundle is gathered by scanning
  components for `i-lucide-*`; a name that is only in a `.ts` file is not
  bundled and is fetched from the Iconify API at runtime.

## Development

```sh
docker compose -f compose.dev.yaml up -d                    # pg, server :8000, client :5173
docker compose -f compose.dev.yaml exec server python scripts/seed.py   # 15 sample notes
```

- **Behind code-server**, start it with
  `DEV_BASE=/absproxy/5173/ DEV_ALLOWED_HOSTS=code.meizuno.com DEV_HMR_CLIENT_PORT=443 DEV_HMR_PROTOCOL=wss`
  and open `https://code.meizuno.com/absproxy/5173/`.
- **Signing in in dev needs no Google.** There is no sign-in page: "Log in"
  goes straight to Google, except where the server offers only the dev
  sign-in. There it opens a dialog for `dev@`, `alice@` or `bob@example.com`
  (`NOTES_DEV_LOGIN`, which the image refuses).

## Before calling work done

Both gates must be clean. CI runs the same ones (`.github/workflows/tests.yml`).

```sh
docker compose -f compose.dev.yaml exec server make verify    # ruff · mypy (strict) · pytest -W error
docker compose -f compose.dev.yaml exec client sh -c 'pnpm build && pnpm typecheck && pnpm test'
```

The client is built before it is type-checked: the Nuxt UI plugin writes the
component prop types that `vue-tsc` then reads.

## Rules that hold everywhere

- **Code, identifiers, comments and commit messages are in English.**
  Conventional Commits; see `.claude/skills/git-commit`.
- **Commits** are authored as Meizuno <yuramiron16@gmail.com>.
- **Changes go through a branch and a pull request,** never straight to `main`.
  Pushing to `main` deploys.
- **The API contract is shared.** The client, ai-chat (MCP and
  `/api/prompts/notes`) and old links all depend on it: paths, JSON shapes,
  status codes, and the NDJSON list. Change it only on purpose, on both sides,
  with tests.
- **No secrets in the repo.** Configuration is `NOTES_*` env. The README has the
  full list.
