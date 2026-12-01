import type {
  ApiToken,
  AuthConfig,
  Backlink,
  CreateNoteInput,
  DeleteNoteResult,
  Graph,
  Language,
  ListNotesQuery,
  MeResponse,
  MintedToken,
  Note,
  NoteListLine,
  Revision,
  RevisionSummary,
  TagCount,
  TranslationInput,
  TreeNote,
  UpdateNoteInput,
  UploadedFile,
} from "./types";
import { withBase } from "./base";
import { apiFetch, apiResponse, JSON_HEADERS } from "./http";
import { readNdjson } from "./ndjson";

// Every call the pages make, typed end to end. The Nuxt app's useFetch /
// $fetch calls, one for one; each goes through apiFetch, which refreshes an
// expired session once and replays the request before giving up on it.

const post = (body: unknown): RequestInit => ({ method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
const put = (body: unknown): RequestInit => ({ method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(body) });
const del: RequestInit = { method: "DELETE" };

/** A note is addressed by slug or uuid; either way it is one path segment. */
const notePath = (key: string) => `/api/notes/${encodeURIComponent(key)}`;

function query(params: ListNotesQuery): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

/**
 * Which sign-ins the server offers: GET /api/auth/config, `{google, devLogin}`.
 *
 * The one place to change if the server says it differently. Whatever goes
 * wrong — no such route, an error, another shape — reads as "Google only":
 * dev sign-in is a convenience for the dev stack, and production must never
 * offer it.
 */
async function authConfig(): Promise<AuthConfig> {
  try {
    const answer = await apiFetch<Partial<AuthConfig>>("/api/auth/config", { noRetry: true });
    return { google: answer?.google !== false, devLogin: answer?.devLogin === true };
  } catch {
    return { google: true, devLogin: false };
  }
}

export const api = {
  // ── auth ──────────────────────────────────────────────────────────────────
  me: () => apiFetch<MeResponse>("/api/auth/me"),
  // Best-effort and never retried: the session is being ended either way.
  logout: () => apiFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST", noRetry: true }),
  authConfig,
  /**
   * A top-level navigation, not a fetch: Google's round trip ends in
   * redirects, the last one to `back` (an app path; the server refuses
   * anything that is not local).
   */
  googleSignInUrl: (back = "/") => withBase(`/api/auth/google?return=${encodeURIComponent(back)}`),
  /**
   * Dev sign-in (NOTES_DEV_LOGIN only): answers like /api/auth/me with the
   * session cookies set. 403 `not_allowed` for an address off the allow-list,
   * 404 where it is switched off.
   */
  devSignIn: (email: string) =>
    apiFetch<MeResponse>(`/api/auth/dev?email=${encodeURIComponent(email)}`, { noRetry: true }),

  // ── notes ─────────────────────────────────────────────────────────────────
  /** In `language` when the note has a version in it; without one, in the
   *  interface's (the server reads its cookie), else as written. */
  getNote: (key: string, language?: Language) =>
    apiFetch<Note>(language ? `${notePath(key)}?lang=${language}` : notePath(key)),
  saveTranslation: (key: string, language: Language, input: TranslationInput) =>
    apiFetch<Note>(`${notePath(key)}/translations/${language}`, put(input)),
  deleteTranslation: (key: string, language: Language) =>
    apiFetch<DeleteNoteResult>(`${notePath(key)}/translations/${language}`, del),
  /** The notes that link to this one, by title, each titled in the interface's
   *  language (the server reads its cookie). 404 where the note is. */
  getBacklinks: (key: string) => apiFetch<Backlink[]>(`${notePath(key)}/backlinks`),
  createNote: (input: CreateNoteInput) => apiFetch<Note>("/api/notes", post(input)),
  updateNote: (key: string, input: UpdateNoteInput) => apiFetch<Note>(notePath(key), put(input)),
  deleteNote: (key: string) => apiFetch<DeleteNoteResult>(notePath(key), del),
  /** Every note the viewer may see, oldest first — the sidebar tree and the form's folder list. */
  getTree: () => apiFetch<TreeNote[]>("/api/notes/tree"),
  getGraph: () => apiFetch<Graph>("/api/graph"),
  listTags: () => apiFetch<TagCount[]>("/api/tags"),
  /** Notes sharing a tag with this one, the most in common first. */
  getRelated: (key: string) => apiFetch<TreeNote[]>(`${notePath(key)}/related`),
  /**
   * An image for a note, as multipart `file`. The server reads what it is
   * from its bytes: 415 `unsupported_image`, 413 `file_too_large`. The
   * browser writes the multipart boundary, so no Content-Type is set here.
   */
  uploadFile: (file: File) => {
    const body = new FormData();
    body.append("file", file, file.name || "image");
    return apiFetch<UploadedFile>("/api/files", { method: "POST", body });
  },

  // ── history (whoever may edit the note; 404 for anybody else) ────────────
  /** One version's history, newest first: the note as written when `language`
   *  is its own, its version in `language` otherwise. Never the cookie's. */
  listRevisions: (key: string, language: Language) =>
    apiFetch<RevisionSummary[]>(`${notePath(key)}/revisions?lang=${language}`),
  getRevision: (key: string, revision: number) => apiFetch<Revision>(`${notePath(key)}/revisions/${revision}`),
  /** Puts the state back; answers with the note in that version, as a save does. */
  restoreRevision: (key: string, revision: number) =>
    apiFetch<Note>(`${notePath(key)}/revisions/${revision}/restore`, { method: "POST" }),

  /**
   * GET /api/export: the zip of Markdown files the reader may export — a
   * folder's and below, or the whole vault's. An address for the browser
   * to download from, not a fetch: it streams the archive to disk itself.
   */
  exportUrl: (folder?: string) =>
    withBase(folder ? `/api/export?folder=${encodeURIComponent(folder)}` : "/api/export"),

  /**
   * GET /api/notes, read as the stream it is: `{meta}` first, then one
   * `{item}` per note as the server sends it.
   */
  async *listNotes(params: ListNotesQuery = {}): AsyncGenerator<NoteListLine> {
    const res = await apiResponse(`/api/notes${query(params)}`);
    if (!res.body) return;
    yield* readNdjson<NoteListLine>(res.body);
  },

  // ── personal API tokens (Forma's request and response shapes) ─────────────
  listTokens: () => apiFetch<{ pats: ApiToken[] }>("/api/tokens").then((r) => r.pats),
  createToken: (name: string) => apiFetch<MintedToken>("/api/tokens", post({ name })),
  /** Answers with what is left, so the list needs no second request. */
  revokeToken: (id: ApiToken["id"]) =>
    apiFetch<{ pats: ApiToken[] }>(`/api/tokens/${encodeURIComponent(String(id))}`, del).then((r) => r.pats),
};
