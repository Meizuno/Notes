import { nextTick, onMounted, onUnmounted, ref, watch, type Ref } from "vue";

import type { UploadedFile } from "../lib/types";
import { filesOf, useImageUpload } from "./useImageUpload";

const PLACEHOLDER_RE = /!\[image]\(base64:#(\d+)\)/g;
const FULL_RE = /!\[image]\(data:image\/[^)]+\)/g;

// Minimal structural shape of the UTextarea component instance we reach into —
// enough to find the native <textarea> element.
export interface TextareaHost {
  textareaRef?: HTMLTextAreaElement | null;
  $el?: HTMLElement | null;
}

function getTextareaEl(ref: Readonly<Ref<TextareaHost | null>>): HTMLTextAreaElement | null {
  const comp = ref.value;
  if (!comp) return null;
  // UTextarea exposes the native element via textareaRef or $el
  return comp.textareaRef ?? comp.$el?.querySelector("textarea") ?? null;
}

export interface ImagePasteOptions {
  /** Says an image did not make it into the note, and why. */
  onError: (file: File, reason: string) => void;
  /** The upload; POST /api/files unless a test says otherwise. */
  upload?: (file: File) => Promise<UploadedFile>;
}

// Images pasted or dropped into the editor are uploaded (useImageUpload) and
// the note shows them by their /api/files/ path.
//
// Notes written before uploads carry pasted screenshots as data: URIs. Shown
// verbatim they would bury the text under kilobytes of base64, so the editor
// shows a short `![image](base64:#N)` placeholder for each and swaps the data
// back in on every edit.
export function useImagePaste(
  content: Ref<string>,
  textareaRef: Readonly<Ref<TextareaHost | null>>,
  opts: ImagePasteOptions,
) {
  const images = ref<Map<number, string>>(new Map());
  let nextId = 0;

  function extractImages(raw: string): string {
    return raw.replace(FULL_RE, (match) => {
      const id = nextId++;
      const src = match.slice("![image](".length, -1);
      images.value.set(id, src);
      return `![image](base64:#${id})`;
    });
  }

  function restoreImages(display: string): string {
    return display.replace(PLACEHOLDER_RE, (_, idStr: string) => {
      const src = images.value.get(Number(idStr));
      return src ? `![image](${src})` : `![image](base64:#${idStr})`;
    });
  }

  const displayContent = ref(extractImages(content.value));

  watch(content, (val) => {
    const restored = restoreImages(displayContent.value);
    if (val !== restored) {
      displayContent.value = extractImages(val);
    }
  });

  watch(displayContent, (val) => {
    content.value = restoreImages(val);
  });

  const { add, uploading } = useImageUpload({
    text: displayContent,
    textarea: () => getTextareaEl(textareaRef),
    onError: opts.onError,
    upload: opts.upload,
  });

  // A file is being dragged over the text: the form shows where it will go.
  const dragging = ref(false);
  const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

  function onPaste(e: ClipboardEvent) {
    const files = filesOf(e.clipboardData).filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void add(files);
  }

  function onDragOver(e: DragEvent) {
    if (!carriesFiles(e)) return;
    // Taken, or the browser opens the file in place of the app.
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    dragging.value = true;
  }

  function onDragLeave() {
    dragging.value = false;
  }

  function onDrop(e: DragEvent) {
    dragging.value = false;
    const files = filesOf(e.dataTransfer);
    // Dropped text is the textarea's own business.
    if (!files.length) return;
    e.preventDefault();
    void add(files);
  }

  const listeners = [
    ["paste", onPaste],
    ["dragover", onDragOver],
    ["dragleave", onDragLeave],
    ["drop", onDrop],
  ] as const;

  // Watch for the textarea to appear (may be behind v-if)
  let currentEl: HTMLTextAreaElement | null = null;

  function listen(el: HTMLTextAreaElement, on: boolean) {
    for (const [name, handler] of listeners) {
      if (on) el.addEventListener(name, handler as EventListener);
      else el.removeEventListener(name, handler as EventListener);
    }
  }

  function attach() {
    const el = getTextareaEl(textareaRef);
    if (el === currentEl) return;
    if (currentEl) listen(currentEl, false);
    currentEl = el;
    if (el) listen(el, true);
  }

  watch(textareaRef, attach, { flush: "post" });
  onMounted(() => nextTick(attach));
  onUnmounted(() => {
    if (currentEl) listen(currentEl, false);
  });

  return { displayContent, dragging, uploading, addImages: add };
}
