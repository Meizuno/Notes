import type { Note } from "./types";

// A note as a Markdown file — the "Download Markdown" action — the way the
// server writes each file of its zip (server/notes/vault/export.py), so one
// note downloaded and the same note exported with its folder are the same
// file: YAML front matter (title, description when there is one, folder,
// tags, status, language, created, updated), a blank line, the text. Keep
// the two in step.

/** What front matter says about a note: the version being read. */
export type ExportedNote = Pick<
  Note,
  | "slug"
  | "title"
  | "description"
  | "folder"
  | "tags"
  | "status"
  | "language"
  | "original_language"
  | "created_at"
  | "updated_at"
  | "content"
>;

// What may not stand as itself in a YAML double-quoted scalar: the quote and
// the backslash, and what a reader would take for a line break or a
// byte-order mark, or not print.
const ESCAPED = /[\\"\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/g;
const ESCAPES: Record<string, string> = { "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/** A YAML double-quoted scalar: whatever the text, read back as written. */
function quoted(text: string): string {
  return `"${text.replace(ESCAPED, (c) => ESCAPES[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}"`;
}

/** The YAML block a note's file starts with, for the version it is. */
export function frontMatter(note: ExportedNote): string {
  const lines = ["---", `title: ${quoted(note.title)}`];
  if (note.description) lines.push(`description: ${quoted(note.description)}`);
  lines.push(
    `folder: ${note.folder ? quoted(note.folder) : "null"}`,
    `tags: [${note.tags.map(quoted).join(", ")}]`,
    `status: ${note.status ?? "null"}`,
    `language: ${note.language}`,
    `created: ${note.created_at}`,
    `updated: ${note.updated_at}`,
    "---",
  );
  return `${lines.join("\n")}\n`;
}

/** The whole file: the front matter, a blank line, the text. */
export function noteMarkdown(note: ExportedNote): string {
  const text = note.content && !note.content.endsWith("\n") ? `${note.content}\n` : note.content;
  return `${frontMatter(note)}\n${text}`;
}

/** `slug.md` for the note as written, `slug.<lang>.md` for a version. */
export function markdownFileName(note: ExportedNote): string {
  return note.language === note.original_language ? `${note.slug}.md` : `${note.slug}.${note.language}.md`;
}

/** Hand the browser a download of `url` without leaving the page. */
export function download(url: string, name = ""): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
}

/** Save text made here as a file. */
export function saveText(name: string, text: string, type = "text/markdown;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  download(url, name);
  // Revoked once the download has had its chance to start.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
