// Starting a note from a template: the app's own starters, which fit a
// developer's vault (their words are the catalogue's, templates.builtin.*),
// and the owner's — any note tagged `template` (the MCP writing guide says
// so too, server/notes/mcp/guide.py).
//
// A template's title and text may say {{date}} (2026-11-30), {{time}}
// (14:05) and {{title}} (the new note's title), filled in when it is used.
// An unknown {{name}} is left as it is: it may be the text's own.

/** The app's own templates, in the order the picker lists them, and the
 *  tags a note from each starts with. (Their icons are TemplatePicker's:
 *  the icon bundle is gathered from components.) */
export const BUILTIN_TEMPLATES = [
  { id: "meeting", tags: ["meeting"] },
  { id: "decision", tags: ["adr"] },
  { id: "howto", tags: ["how-to"] },
  { id: "daily", tags: ["log"] },
  { id: "reading", tags: ["reading"] },
] as const;

export type BuiltinTemplateId = (typeof BUILTIN_TEMPLATES)[number]["id"];

/** The tag that makes a note a template; the new note does not inherit it. */
export const TEMPLATE_TAG = "template";

/** A template, whoever wrote it, as the form takes it. */
export interface TemplateSource {
  title: string;
  content: string;
  /** Where notes from it go; null leaves the form's folder as it is. */
  folder: string | null;
  tags: readonly string[];
}

/** What the new-note form holds when a template is chosen. */
export interface TemplateFields {
  title: string;
  content: string;
  folder: string;
  tags: string[];
}

export interface Placeholders {
  date: string;
  time: string;
  title: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The values of the placeholders now: the local date and time, as an ISO
 *  date and a 24-hour clock, whatever the interface's language. */
export function placeholderValues(now: Date, title: string): Placeholders {
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    title,
  };
}

/** `{{date}}`, `{{ Title }}` and the rest filled in; the unknown left. */
export function fillPlaceholders(text: string, values: Placeholders): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) => {
    const key = name.toLowerCase();
    return Object.hasOwn(values, key) ? values[key as keyof Placeholders] : whole;
  });
}

const hasPlaceholder = (text: string) => /\{\{\s*\w+\s*\}\}/.test(text);

/**
 * The form after a template is chosen. A title already typed is kept, and
 * is what {{title}} says; otherwise the template's title is used only when it
 * has a placeholder in it ("Meeting {{date}}") — a template's own name
 * ("Weekly review template") is not the new note's. The template's folder
 * wins when it has one; its tags join the form's, `template` left out.
 */
export function fromTemplate(source: TemplateSource, form: Pick<TemplateFields, "title" | "folder" | "tags">, now: Date): TemplateFields {
  const typed = form.title.trim();
  const title = typed || (hasPlaceholder(source.title) ? fillPlaceholders(source.title, placeholderValues(now, "")).trim() : "");
  const values = placeholderValues(now, title);
  const tags = [...form.tags, ...source.tags].filter((tag) => tag !== TEMPLATE_TAG);
  return {
    title: typed ? form.title : title,
    content: fillPlaceholders(source.content, values),
    folder: source.folder ?? form.folder,
    tags: [...new Set(tags)],
  };
}
