import { nextTick, ref, type Ref } from "vue";

import { api } from "../lib/api";
import { ApiError } from "../lib/http";
import { t } from "../lib/i18n";
import { UPLOADING } from "../lib/prose";
import type { UploadedFile } from "../lib/types";

// Images put into a note — pasted, dropped or chosen — are uploaded and the
// note shows them as `![alt](/api/files/<id>)`, rather than carrying their
// bytes in its text as data: URIs did (and old notes still do; see
// useImagePaste).
//
// While a file uploads, a placeholder stands where it will go, as Markdown
// the preview shows as its words in a quiet box: `![Uploading shot.png…](
// uploading:…)` (lib/prose.ts, UPLOADING) — never fetched. When the
// upload answers, the placeholder becomes the server's Markdown wherever it
// has moved to as the writer went on typing; when it fails, the placeholder
// goes and the writer is told why. A placeholder the writer deleted is left
// deleted.

/** What the server takes (files/models.py): checked here too, to spare a
 *  round trip; the server decides by the bytes. */
export const UPLOAD_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface ImageUploadOptions {
  /** The text the images go into, as the textarea shows it. */
  text: Ref<string>;
  /** The textarea, for the caret: where images go, and where it stays. */
  textarea: () => HTMLTextAreaElement | null;
  /** Says a file did not make it, and why — the form's toast. */
  onError: (file: File, reason: string) => void;
  /** The upload itself; POST /api/files unless a test says otherwise. */
  upload?: (file: File) => Promise<UploadedFile>;
}

/** A placeholder in the text, and the line breaks it was put in with. */
interface Spot {
  placeholder: string;
  before: string;
  after: string;
}

/** Brackets end Markdown's alt text; a file's name may have them. */
const altText = (name: string) => name.replace(/[\\[\]]/g, "\\$&").replace(/\s+/g, " ");

function reasonFor(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "file_too_large") return t("editor.image.tooLarge");
    if (error.code === "unsupported_image") return t("editor.image.unsupported");
  }
  return error instanceof Error ? error.message : String(error);
}

export function useImageUpload(opts: ImageUploadOptions) {
  const upload = opts.upload ?? api.uploadFile;
  /** Uploads under way; the note is not saved while there are any. */
  const uploading = ref(0);
  // Each placeholder's address is unique to its upload: this editor's
  // stamp, then a count.
  const stamp = Math.random().toString(36).slice(2, 8);
  let count = 0;

  /** Where the caret is, or the end of the text without a textarea. */
  function selection(): [number, number] {
    const el = opts.textarea();
    const end = opts.text.value.length;
    return el ? [el.selectionStart ?? end, el.selectionEnd ?? end] : [end, end];
  }

  /** Puts the caret at `at` once the textarea shows the new text. */
  function caretTo(at: number, focus: boolean) {
    const el = opts.textarea();
    if (!el) return;
    void nextTick(() => {
      if (focus) el.focus();
      el.setSelectionRange(at, at);
    });
  }

  /**
   * The placeholders, each on a line of its own, in place of the selection;
   * each with the line breaks put around it, to be taken out with it.
   */
  function insert(placeholders: string[]): Spot[] {
    const [start, end] = selection();
    const text = opts.text.value;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const lead = before && !before.endsWith("\n") ? "\n" : "";
    const trail = after.startsWith("\n") ? "" : "\n";
    const inserted = `${lead}${placeholders.join("\n")}${trail}`;
    opts.text.value = before + inserted + after;
    caretTo(before.length + inserted.length, true);
    return placeholders.map((placeholder, i) => ({
      placeholder,
      before: i === 0 ? lead : "\n",
      after: i === placeholders.length - 1 ? trail : "",
    }));
  }

  /**
   * The placeholder, wherever it now is, made `replacement` — or taken out
   * with the line breaks it came with, so a failed upload leaves the text as
   * it was. The writer's caret stays where they left it in their words.
   * False when the placeholder is gone.
   */
  function settle(spot: Spot, replacement: string): boolean {
    const text = opts.text.value;
    const at = text.indexOf(spot.placeholder);
    if (at < 0) return false;
    let from = at;
    let to = at + spot.placeholder.length;
    if (!replacement) {
      if (spot.before && text.slice(from - spot.before.length, from) === spot.before) from -= spot.before.length;
      if (spot.after && text.slice(to, to + spot.after.length) === spot.after) to += spot.after.length;
    }
    const el = opts.textarea();
    const held = el && document.activeElement === el ? [el.selectionStart, el.selectionEnd] : null;
    opts.text.value = text.slice(0, from) + replacement + text.slice(to);
    if (el && held) {
      const shift = (p: number) => (p >= to ? p + replacement.length - (to - from) : p > from ? from : p);
      const [start, end] = [shift(held[0]!), shift(held[1]!)];
      void nextTick(() => el.setSelectionRange(start, end));
    }
    return true;
  }

  /**
   * Upload `files` into the text at the caret. A file that is not an image
   * the server takes, or is too large for it, is refused here and said so.
   */
  async function add(files: File[]): Promise<void> {
    const accepted: File[] = [];
    for (const file of files) {
      if (!UPLOAD_TYPES.includes(file.type)) opts.onError(file, t("editor.image.unsupported"));
      else if (file.size > MAX_UPLOAD_BYTES) opts.onError(file, t("editor.image.tooLarge"));
      else accepted.push(file);
    }
    if (!accepted.length) return;

    const spots = insert(
      accepted.map((file) => {
        count += 1;
        const words = t("editor.image.uploading", { name: altText(file.name || "image") });
        return `![${words}](${UPLOADING}${stamp}-${count})`;
      }),
    );
    uploading.value += accepted.length;
    await Promise.all(
      accepted.map(async (file, i) => {
        const spot = spots[i]!;
        try {
          const uploaded = await upload(file);
          settle(spot, uploaded.markdown);
        } catch (error) {
          settle(spot, "");
          opts.onError(file, reasonFor(error));
        } finally {
          uploading.value -= 1;
        }
      }),
    );
  }

  return { add, uploading };
}

/** The image files on a clipboard or in a drop; empty when there are none. */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.files?.length) return Array.from(data.files);
  return Array.from(data.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}
