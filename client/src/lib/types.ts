// The shapes the server answers with, field for field.
//
// The Nuxt app shared these with its server through shared/schemas/note.ts;
// the server is Python now, so they are written down here and kept to its JSON
// exactly — snake_case where the notes API has always spoken it, and timestamps
// as the ISO strings they are on the wire.

/** Who may read a note. The Postgres enum `note_visibility`. */
export type Visibility = "PRIVATE" | "PROTECTED" | "PUBLIC";

export const VISIBILITY_VALUES: readonly Visibility[] = ["PRIVATE", "PROTECTED", "PUBLIC"];

/**
 * One note, as GET/POST /api/notes and GET/PUT /api/notes/{key} return it (the
 * server's NoteRow projection — never user_id or is_deleted).
 */
/** Where a note stands, when its writer says. */
export type NoteStatus = "draft" | "ready" | "archived";
export const NOTE_STATUSES: readonly NoteStatus[] = ["draft", "ready", "archived"];

/** GET /api/tags: a tag on a visible note, and how many carry it. */
export interface TagCount {
  tag: string;
  notes: number;
}

/** A language a note, or a version of one, can be in: the interface's. */
export type Language = "en" | "uk" | "cs";

export interface Note {
  id: string;
  slug: string;
  title: string;
  folder: string | null;
  description: string | null;
  content: string;
  visibility: Visibility;
  /** Readable by anyone holding the URL. Always true for a PUBLIC note. */
  is_shared: boolean;
  created_at: string;
  updated_at: string;
  /** The version this is: title, description, content and updated_at are its. */
  language: Language;
  /** The language the note was written in. */
  original_language: Language;
  /** Every language it can be read in, the original's first. */
  languages: Language[];
  /** The note's, whatever the version: lower-cased, without the #. */
  tags: string[];
  status: NoteStatus | null;
}

/** PUT /api/notes/{key}/translations/{language}: the version in it. */
export interface TranslationInput {
  title: string;
  content: string;
  description: string | null;
}

/** POST /api/notes. Only `title` is required; the server fills the rest. */
export interface CreateNoteInput {
  title: string;
  content?: string;
  folder?: string | null;
  description?: string | null;
  visibility?: Visibility;
  is_shared?: boolean;
  /** Guessed from the text by the server when left out. */
  language?: Language;
  tags?: string[];
  status?: NoteStatus | null;
}

/** PUT /api/notes/{key}. A key left out is left unchanged. */
export interface UpdateNoteInput {
  title?: string;
  content?: string;
  folder?: string | null;
  description?: string | null;
  visibility?: Visibility;
  is_shared?: boolean;
  /** The original's language; a translation has its own endpoint. */
  language?: Language;
  tags?: string[];
  /** null clears it. */
  status?: NoteStatus | null;
}

/** DELETE /api/notes/{key} — echoes the key it was given. */
export interface DeleteNoteResult {
  deleted: string;
}

/** One row of GET /api/notes/tree (oldest first). */
export interface TreeNote {
  id: string;
  slug: string;
  title: string;
  folder: string | null;
  created_at: string;
}

/** GET /api/graph: notes and the folder pseudo-nodes they hang off. */
export interface GraphNode {
  /** A note's uuid, or `folder:<full path>` for a folder. Opaque. */
  id: string;
  /** Note nodes only — drives the /<slug> link. */
  slug?: string;
  title: string;
  type: "note" | "folder";
  /** The parent folder path; null at the root. */
  folder: string | null;
  /** Degree. */
  links: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** GET /api/notes query. Every field optional; the server has the defaults. */
export interface ListNotesQuery {
  search?: string;
  folder?: string;
  /** 1–100, default 20. */
  limit?: number;
  offset?: number;
}

/** The first NDJSON line of GET /api/notes. */
export interface NoteListMeta {
  total: number;
  hasMore: boolean;
}

/** Every NDJSON line after the first. No slug: the list has never carried one. */
export interface NoteListItem {
  id: string;
  title: string;
  folder: string | null;
  updated_at: string;
  snippet: string | null;
  tags: string[];
  status: NoteStatus | null;
}

/** One line of the GET /api/notes stream: `{"meta":…}` first, then `{"item":…}` each. */
export type NoteListLine = { meta: NoteListMeta } | { item: NoteListItem };

/**
 * One row of GET /api/notes/{key}/backlinks: a note that links to this one,
 * titled in the reader's language, ordered by title.
 */
export interface Backlink {
  id: string;
  slug: string;
  title: string;
  folder: string | null;
  /** The line or sentence the link is in, as plain text (~160 characters). */
  context: string;
  /** Where the link's own words are in `context`: [start, end), as string indexes. */
  link: [number, number];
}

/** The signed-in user, as GET /api/auth/me answers. */
export interface AuthUser {
  id: string;
  email: string | null;
  name: string | null;
  picture: string | null;
}

export interface MeResponse {
  user: AuthUser;
}

/** GET /api/auth/config: which sign-ins this deployment offers. */
export interface AuthConfig {
  /** Google sign-in is configured. */
  google: boolean;
  /** GET /api/auth/dev?email=… is open (NOTES_DEV_LOGIN, never in the image). */
  devLogin: boolean;
}

/**
 * A personal API token, as the server lists it — Forma's `Pat` without its
 * scopes (a notes token has none). The secret is not here: it comes back
 * once, from the create call, and never again.
 */
export interface ApiToken {
  id: number;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

/** POST /api/tokens: the raw token, the only time it exists outside the server. */
export interface MintedToken {
  token: string;
  pat: ApiToken;
}

/** How a change was made: in the app, or through a personal API token (MCP, ai-chat). */
export type RevisionVia = "web" | "token";

/**
 * One row of GET /api/notes/{key}/revisions, newest first: a state of one
 * version of a note that a change replaced. `created_at` is when that change
 * was made, `author` who made it (null when the vault does not know them).
 */
export interface RevisionSummary {
  id: number;
  /** The language the state was in. */
  language: Language;
  /** A state of the note as written; false for a version in another language. */
  original: boolean;
  created_at: string;
  author: string | null;
  /** The change was the reader's own. */
  yours: boolean;
  via: RevisionVia;
  /** The API token's name, when `via` is "token". */
  token: string | null;
  title: string;
  /** The text's length, in characters. */
  size: number;
}

/**
 * GET /api/notes/{key}/revisions/{id}: the row and the state itself. The
 * folder, tags, status, visibility and sharing are the note's, kept with a
 * state of the note as written; null in a translation's.
 */
export interface Revision extends RevisionSummary {
  description: string | null;
  content: string;
  folder: string | null;
  tags: string[] | null;
  status: NoteStatus | null;
  visibility: Visibility | null;
  is_shared: boolean | null;
}

/**
 * POST /api/files: an image uploaded into a note. `url` and `markdown` are
 * root-absolute (`/api/files/<id>`), the same wherever the app is served;
 * the renderer puts the app's base in front (lib/prose.ts).
 */
export interface UploadedFile {
  id: string;
  url: string;
  /** `![alt](/api/files/<id>)`, the alt text from the file's name. */
  markdown: string;
  /** What the file's bytes say it is, never what the browser declared. */
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
}
