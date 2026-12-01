// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, ref, watch, type Ref } from "vue";

import { useImagePaste, type TextareaHost } from "../../composables/useImagePaste";
import { MAX_UPLOAD_BYTES, useImageUpload } from "../../composables/useImageUpload";
import { ApiError } from "../http";
import type { UploadedFile } from "../types";

// Images put into the editor: a placeholder at the caret while each uploads,
// the server's Markdown in its place when it is done, and nothing left of it
// — but a word to the writer — when it is not.

const ID = "0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c";

const png = (name = "shot.png", size = 8) => new File([new Uint8Array(size)], name, { type: "image/png" });

const uploaded = (alt: string): UploadedFile => ({
  id: ID,
  url: `/api/files/${ID}`,
  markdown: `![${alt}](/api/files/${ID})`,
  mime: "image/png",
  size: 8,
  width: 1,
  height: 1,
});

/** An upload that answers when the test says so. */
function deferred() {
  let answer!: (file: UploadedFile) => void;
  let refuse!: (error: unknown) => void;
  const upload = vi.fn(
    () =>
      new Promise<UploadedFile>((resolve, reject) => {
        answer = resolve;
        refuse = reject;
      }),
  );
  return { upload, answer: (f: UploadedFile) => answer(f), refuse: (e: unknown) => refuse(e) };
}

const PLACEHOLDER = /!\[Uploading shot\.png…\]\(uploading:[a-z0-9]+-\d+\)/;

function textarea(value: string, caret = value.length): HTMLTextAreaElement {
  const el = document.createElement("textarea");
  el.value = value;
  document.body.append(el);
  el.setSelectionRange(caret, caret);
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("an image put into the text", () => {
  it("stands as a placeholder on a line of its own at the caret while it uploads", async () => {
    const text = ref("Before after");
    const el = textarea(text.value, "Before".length);
    const { upload, answer } = deferred();
    const onError = vi.fn();
    const { add, uploading } = useImageUpload({ text, textarea: () => el, onError, upload });

    const done = add([png()]);
    expect(text.value).toMatch(new RegExp(`^Before\\n${PLACEHOLDER.source}\\n after$`));
    expect(uploading.value).toBe(1);
    expect(upload).toHaveBeenCalledOnce();

    answer(uploaded("shot"));
    await done;
    expect(text.value).toBe(`Before\n![shot](/api/files/${ID})\n after`);
    expect(uploading.value).toBe(0);
    expect(onError).not.toHaveBeenCalled();
  });

  it("lands where its placeholder went while the writer kept typing", async () => {
    const text = ref("");
    const el = textarea("");
    // What v-model does: the textarea shows the text as it changes.
    watch(text, (value) => (el.value = value), { flush: "sync" });
    const { upload, answer } = deferred();
    const { add } = useImageUpload({ text, textarea: () => el, onError: vi.fn(), upload });

    const done = add([png()]);
    // The caret is put after the placeholder before anybody can type.
    await nextTick();
    expect(el.selectionStart).toBe(text.value.length);
    text.value = `Typed above.\n\n${text.value}And below.`;
    el.focus();
    el.setSelectionRange(text.value.length, text.value.length);

    answer(uploaded("shot"));
    await done;
    await nextTick();
    expect(text.value).toBe(`Typed above.\n\n![shot](/api/files/${ID})\nAnd below.`);
    // The writer's caret stays at the end of their words.
    expect(el.selectionStart).toBe(text.value.length);
  });

  it("goes when the upload fails, leaving the text as it was — and the writer is told why", async () => {
    const text = ref("One\n\nTwo");
    const el = textarea(text.value, "One\n".length);
    const { upload, refuse } = deferred();
    const onError = vi.fn();
    const { add, uploading } = useImageUpload({ text, textarea: () => el, onError, upload });

    const done = add([png()]);
    expect(text.value).toMatch(PLACEHOLDER);
    refuse(new ApiError(413, "An image may be at most 10 MB", "file_too_large"));
    await done;
    expect(text.value).toBe("One\n\nTwo");
    expect(uploading.value).toBe(0);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: "shot.png" }), "An image can be at most 10 MB.");
  });

  it("takes the line breaks it brought with it when it goes", async () => {
    for (const [value, caret] of [
      ["Before after", 6],
      ["Line\nNext", 4],
      ["Line\nNext", 5],
      ["", 0],
    ] as const) {
      const text = ref<string>(value);
      const el = textarea(value, caret);
      const { upload, refuse } = deferred();
      const { add } = useImageUpload({ text, textarea: () => el, onError: vi.fn(), upload });
      const done = add([png()]);
      expect(text.value).toMatch(PLACEHOLDER);
      refuse(new TypeError("Failed to fetch"));
      await done;
      expect(text.value).toBe(value);
    }
  });

  it("stays out when the writer deleted its placeholder", async () => {
    const text = ref("");
    const { upload, answer } = deferred();
    const { add } = useImageUpload({ text, textarea: () => null, onError: vi.fn(), upload });
    const done = add([png()]);
    text.value = "Changed my mind.";
    answer(uploaded("shot"));
    await done;
    expect(text.value).toBe("Changed my mind.");
  });

  it("is refused before any upload when the server would refuse it", async () => {
    const text = ref("");
    const upload = vi.fn();
    const onError = vi.fn();
    const { add } = useImageUpload({ text, textarea: () => null, onError, upload });
    const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
    await add([svg, png("huge.png", MAX_UPLOAD_BYTES + 1)]);
    expect(upload).not.toHaveBeenCalled();
    expect(text.value).toBe("");
    expect(onError.mock.calls.map(([file, reason]) => [file.name, reason])).toEqual([
      ["logo.svg", "Only PNG, JPEG, GIF, WebP and AVIF images can be added."],
      ["huge.png", "An image can be at most 10 MB."],
    ]);
  });

  it("puts several, one per line, each in its place as it arrives", async () => {
    const text = ref("");
    const answers: Array<(f: UploadedFile) => void> = [];
    const upload = vi.fn(() => new Promise<UploadedFile>((resolve) => answers.push(resolve)));
    const { add } = useImageUpload({ text, textarea: () => null, onError: vi.fn(), upload });
    const done = add([png("a.png"), png("b.png")]);
    expect(text.value.split("\n").filter(Boolean)).toHaveLength(2);
    answers[1]!({ ...uploaded("b"), markdown: "![b](/api/files/b)" });
    answers[0]!({ ...uploaded("a"), markdown: "![a](/api/files/a)" });
    await done;
    expect(text.value).toBe("![a](/api/files/a)\n![b](/api/files/b)\n");
  });
});

describe("the editor's textarea", () => {
  /** useImagePaste on a real textarea, inside a mounted component. */
  async function editor(initial: string) {
    const content = ref(initial);
    const el = textarea(initial);
    const host: Ref<TextareaHost | null> = ref({ textareaRef: el });
    const { upload, answer } = deferred();
    const onError = vi.fn();
    let state!: ReturnType<typeof useImagePaste>;
    const app = createApp(
      defineComponent({
        setup() {
          state = useImagePaste(content, host, { onError, upload });
          return () => h("div");
        },
      }),
    );
    app.mount(document.createElement("div"));
    await nextTick();
    await nextTick();
    return { content, el, upload, answer, onError, state, app };
  }

  function event(type: string, data: object) {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: data });
    return e;
  }

  it("uploads a pasted image instead of writing it into the note", async () => {
    const { content, el, upload, answer, app } = await editor("");
    const paste = event("paste", { files: [png()], items: [] });
    el.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(upload).toHaveBeenCalledOnce();
    answer(uploaded("image"));
    await vi.waitFor(() => expect(content.value).toBe(`![image](/api/files/${ID})\n`));
    expect(content.value).not.toContain("data:");
    app.unmount();
  });

  it("leaves pasted text to the textarea", async () => {
    const { el, upload, app } = await editor("");
    const paste = event("paste", { files: [], items: [{ kind: "string", type: "text/plain", getAsFile: () => null }] });
    el.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(false);
    expect(upload).not.toHaveBeenCalled();
    app.unmount();
  });

  it("takes a dropped file, and shows where it will go while it is dragged", async () => {
    const { content, el, upload, answer, state, app } = await editor("Text");
    const over = event("dragover", { types: ["Files"], files: [], dropEffect: "none" });
    el.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(state.dragging.value).toBe(true);
    const drop = event("drop", { types: ["Files"], files: [png()] });
    el.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(state.dragging.value).toBe(false);
    expect(state.uploading.value).toBe(1);
    answer(uploaded("shot"));
    await vi.waitFor(() => expect(content.value).toBe(`Text\n![shot](/api/files/${ID})\n`));
    expect(upload).toHaveBeenCalledOnce();
    app.unmount();
  });

  it("leaves dropped text to the textarea", async () => {
    const { el, upload, state, app } = await editor("");
    const over = event("dragover", { types: ["text/plain"], files: [] });
    el.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false);
    expect(state.dragging.value).toBe(false);
    const drop = event("drop", { types: ["text/plain"], files: [], items: [] });
    el.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(false);
    expect(upload).not.toHaveBeenCalled();
    app.unmount();
  });

  it("still shows an old note's pasted data: image as a short placeholder", async () => {
    const data = `![image](data:image/png;base64,${"A".repeat(400)})`;
    const { content, state, app } = await editor(`Old ${data} note`);
    expect(state.displayContent.value).toBe("Old ![image](base64:#0) note");
    state.displayContent.value += "!";
    await nextTick();
    expect(content.value).toBe(`Old ${data} note!`);
    app.unmount();
  });
});
