// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, type App as VueApp } from "vue";
import ui from "@nuxt/ui/vue-plugin";

import App from "../../App.vue";
import router from "../../router";
import { loadUser } from "../../composables/useAuth";
import type { UploadedFile } from "../types";

// Images in the real editor, on /new against a fake server: the toolbar's
// Image button, a file dropped on the text, a paste — each uploaded to
// /api/files, a placeholder in the text meanwhile, the server's Markdown in
// its place after, and the preview drawing it.

const ID = "0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Each upload answers when the test says so, in the order they were sent.
const uploads: Array<{ file: File; answer: (r: Response) => void }> = [];

const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
  const url = String(input);
  if (url === "/api/auth/me") return json(200, { user: { id: "u1", email: "a@example.com", name: "A", picture: null } });
  if (url === "/api/notes/tree" || url === "/api/tags") return json(200, []);
  if (url === "/api/graph") return json(200, { nodes: [], edges: [] });
  if (url === "/api/files" && init?.method === "POST") {
    const file = (init.body as FormData).get("file") as File;
    return new Promise<Response>((answer) => uploads.push({ file, answer }));
  }
  return json(404, { detail: "Not Found" });
});

const stored = (name: string): UploadedFile => ({
  id: ID,
  url: `/api/files/${ID}`,
  markdown: `![${name}](/api/files/${ID})`,
  mime: "image/png",
  size: 8,
  width: 2,
  height: 2,
});

let app: VueApp;
let root: HTMLElement;

async function settle() {
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
  }
}

const png = (name: string) => new File([new Uint8Array(8)], name, { type: "image/png" });
const text = () => root.querySelector<HTMLTextAreaElement>("main textarea")!;
const saveButton = () =>
  Array.from(root.querySelectorAll<HTMLButtonElement>("main button[type=submit]")).find((b) =>
    b.textContent?.includes("Save"),
  )!;

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;

  await loadUser();
  root = document.createElement("div");
  document.body.append(root);
  app = createApp(App).use(router).use(ui);
  await router.push("/new?title=Pictures");
  await router.isReady();
  app.mount(root);
  await settle();
});

afterAll(() => {
  app.unmount();
  vi.unstubAllGlobals();
});

describe("images in the editor", () => {
  it("has an Image button in the toolbar that chooses only what the server takes", () => {
    expect(root.querySelector('main button[aria-label="Image"]')).not.toBeNull();
    const picker = root.querySelector<HTMLInputElement>("main input[data-image-picker]")!;
    expect(picker.type).toBe("file");
    expect(picker.multiple).toBe(true);
    expect(picker.accept).toBe("image/png,image/jpeg,image/gif,image/webp,image/avif");
  });

  it("uploads a chosen file, holding the note back until it is in", async () => {
    const picker = root.querySelector<HTMLInputElement>("main input[data-image-picker]")!;
    Object.defineProperty(picker, "files", { value: [png("chosen.png")], configurable: true });
    picker.dispatchEvent(new Event("change"));
    await settle();

    expect(uploads.map((u) => u.file.name)).toEqual(["chosen.png"]);
    expect(text().value).toMatch(/^!\[Uploading chosen\.png…\]\(uploading:[a-z0-9]+-1\)\n$/);
    expect(saveButton().disabled).toBe(true);

    uploads[0]!.answer(json(200, stored("chosen")));
    await settle();
    expect(text().value).toBe(`![chosen](/api/files/${ID})\n`);
    expect(saveButton().disabled).toBe(false);
    // Debounced; drawn through the sanitizer and prose, under the app's base.
    await new Promise((r) => setTimeout(r, 200));
    await settle();
    const preview = root.querySelector<HTMLImageElement>("main .prose img")!;
    expect(preview.getAttribute("src")).toBe(`/api/files/${ID}`);
    expect(preview.alt).toBe("chosen");
  });

  it("takes a dropped file, and takes its placeholder out again when the server refuses it", async () => {
    const before = text().value;
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [png("fake.png")] } });
    text().dispatchEvent(drop);
    await settle();
    expect(drop.defaultPrevented).toBe(true);
    expect(text().value).toContain("![Uploading fake.png…]");

    uploads[1]!.answer(
      json(415, {
        code: "unsupported_image",
        message: "Only PNG, JPEG, GIF, WebP and AVIF images can be uploaded",
      }),
    );
    await settle();
    expect(text().value).toBe(before);
    expect(document.body.textContent).toContain("Couldn't upload fake.png");
    expect(document.body.textContent).toContain("Only PNG, JPEG, GIF, WebP and AVIF images can be added.");
  });

  it("uploads a pasted screenshot rather than writing it into the note", async () => {
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files: [png("image.png")], items: [] } });
    text().dispatchEvent(paste);
    await settle();
    expect(paste.defaultPrevented).toBe(true);
    uploads[2]!.answer(json(200, stored("image")));
    await settle();
    expect(text().value).toContain(`![image](/api/files/${ID})`);
    expect(text().value).not.toContain("data:");
  });
});
