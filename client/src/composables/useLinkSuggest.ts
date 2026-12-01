import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, watchEffect, type Ref } from "vue";

import { api } from "../lib/api";
import {
  applyReplacement,
  findTrigger,
  linkMarkdown,
  linkReplacement,
  noteHeadings,
  type LinkTrigger,
  type NoteHeading,
} from "../lib/link-suggest";
import { fold, rankByTitle } from "../lib/note-match";
import { caretPosition, typeInto } from "../lib/textarea";
import type { TreeNote } from "../lib/types";
import { useRecentNotes } from "./useRecentNotes";
import { useVault } from "./useVault";

// `[[` in the editor: a list of the vault's notes at the caret, narrowed as
// the title is typed, and the chosen one written in as a Markdown link
// (lib/link-suggest.ts). `[[Title#` lists that note's headings instead.
//
// The textarea keeps the focus the whole time — the list is a listbox the
// textarea controls (aria-activedescendant), moved with ↑ ↓, chosen with
// Enter or Tab, closed with Esc, and answering the mouse without taking the
// focus. The link is typed in as the toolbar types its edits, so one Ctrl+Z
// takes it back to the `[[` that was there.
//
// The notes are the sidebar's tree (useVault): no request of its own, but
// one for a note's headings, once per note.

/** One row of the list: a note, or a heading of the note being linked to. */
export interface LinkSuggestion {
  key: string;
  kind: "note" | "heading";
  /** The note's title, or the heading's words. */
  label: string;
  /** The note's folder, shown dimmed; null for a heading or the root. */
  folder: string | null;
  /** The letters of `label` that matched, by code point. */
  hits: number[];
  /** A heading's level, for its indent. */
  depth: number;
  note: TreeNote;
  heading: NoteHeading | null;
}

/** Where the list goes in its box, and which way it opens. */
export interface SuggestPlacement {
  /** From the box's top: below the caret's line, or above it (`above`). */
  top: number;
  left: number;
  above: boolean;
  /** Docked: the box's full width, as on a phone. */
  docked: boolean;
  maxHeight: number;
}

interface Options {
  /** The textarea, once it exists. */
  editor: () => HTMLTextAreaElement | null;
  /** The textarea's v-model: what is set when the browser cannot type. */
  text: Ref<string>;
  /** The positioned box the list is drawn in, around the textarea. */
  box: Ref<HTMLElement | null>;
}

const LIMIT = 8;
/** The list's width on a large screen (w-80), to keep it inside the box. */
const LIST_WIDTH = 320;
const GAP = 4;
/** Narrower than this, the list is docked across the editor's width. */
const PHONE = "(max-width: 39.99rem)";

let lists = 0;

export function useLinkSuggest({ editor, text, box }: Options) {
  const { tree, loadTree } = useVault();
  const { recent } = useRecentNotes();
  const listId = `kb-link-suggest-${++lists}`;

  const trigger = shallowRef<LinkTrigger | null>(null);
  const active = ref(0);
  const placement = shallowRef<SuggestPlacement | null>(null);
  // The `[[` the list was closed on with Esc: it stays closed while the
  // caret is in that one, and opens again for the next.
  let dismissed: number | null = null;

  // A note's headings, by slug: asked for the first time `#` is typed after
  // its title, then kept for as long as the editor is open.
  const headings = shallowRef(new Map<string, NoteHeading[] | "loading" | "failed">());

  /** The note before the `#`: the one titled so, else the best match. */
  const target = computed<TreeNote | null>(() => {
    const typed = trigger.value;
    if (!typed || typed.heading === null) return null;
    const notes = tree.value ?? [];
    const wanted = fold(typed.query);
    return notes.find((n) => fold(n.title) === wanted) ?? rankByTitle(notes, typed.query, 1)[0]?.item ?? null;
  });

  /** With nothing typed yet: the notes opened lately, then the newest. */
  const byRecency = computed(() => {
    const notes = tree.value ?? [];
    const rank = new Map(recent.value.map((key, i) => [key, i]));
    const at = (n: TreeNote) => Math.min(rank.get(n.slug) ?? Infinity, rank.get(n.id) ?? Infinity);
    return [...notes].reverse().sort((a, b) => at(a) - at(b));
  });

  const items = computed<LinkSuggestion[]>(() => {
    const typed = trigger.value;
    if (!typed) return [];
    if (typed.heading === null) {
      const pool = typed.query ? (tree.value ?? []) : byRecency.value;
      return rankByTitle(pool, typed.query, LIMIT).map(({ item, hits }) => ({
        key: item.id,
        kind: "note",
        label: item.title,
        folder: item.folder,
        hits,
        depth: 0,
        note: item,
        heading: null,
      }));
    }
    const note = target.value;
    const found = note ? headings.value.get(note.slug) : undefined;
    if (!note || !Array.isArray(found)) return [];
    const named = found.map((h) => ({ ...h, title: h.text }));
    return rankByTitle(named, typed.heading, LIMIT).map(({ item, hits }) => ({
      key: `${note.id}#${item.anchor}`,
      kind: "heading",
      label: item.text,
      folder: null,
      hits,
      depth: item.depth,
      note,
      heading: item,
    }));
  });

  /** What the list says when it has no rows. */
  const status = computed<"loading" | "noHeadings" | "noMatch" | null>(() => {
    const typed = trigger.value;
    if (!typed || items.value.length) return null;
    if (typed.heading === null) return tree.value === null ? "loading" : "noMatch";
    const note = target.value;
    if (!note) return "noMatch";
    const found = headings.value.get(note.slug);
    if (found === undefined || found === "loading") return "loading";
    return found === "failed" || !found.length || typed.heading ? "noHeadings" : null;
  });

  const open = computed(() => trigger.value !== null && placement.value !== null);

  async function loadHeadings(note: TreeNote) {
    if (headings.value.has(note.slug)) return;
    const set = (value: NoteHeading[] | "loading" | "failed") => {
      headings.value = new Map(headings.value).set(note.slug, value);
    };
    set("loading");
    try {
      set(noteHeadings((await api.getNote(note.slug)).content));
    } catch {
      set("failed");
    }
  }
  watch(target, (note) => {
    if (note) void loadHeadings(note);
  });

  function close() {
    trigger.value = null;
    placement.value = null;
  }

  /** Where the list goes: under the caret's line, or over it when there
   *  is more room there; across the whole box on a phone. */
  function place(el: HTMLTextAreaElement, at: number) {
    const host = box.value;
    if (!host) return;
    const caret = caretPosition(el, at);
    const field = el.getBoundingClientRect();
    const frame = host.getBoundingClientRect();
    // The caret's line, kept to the part of the textarea that shows.
    const lineTop = Math.min(Math.max(caret.top, 0), el.clientHeight - caret.height);
    const screenTop = field.top + lineTop;
    const view = window.visualViewport;
    const viewTop = view?.offsetTop ?? 0;
    const viewBottom = viewTop + (view?.height ?? window.innerHeight);
    const below = viewBottom - (screenTop + caret.height) - GAP;
    const over = screenTop - viewTop - GAP;
    const above = below < 180 && over > below;
    const docked = window.matchMedia?.(PHONE).matches ?? false;
    const left = field.left - frame.left + caret.left;
    placement.value = {
      top: (above ? screenTop - GAP : screenTop + caret.height + GAP) - frame.top,
      left: docked ? 0 : Math.max(0, Math.min(left, frame.width - LIST_WIDTH)),
      above,
      docked,
      maxHeight: Math.max(120, Math.min(288, above ? over : below)),
    };
  }

  /** Read the textarea again: is the caret still in a `[[`, and which. */
  function refresh() {
    const el = editor();
    if (!el || document.activeElement !== el || el.selectionStart !== el.selectionEnd) return close();
    const found = findTrigger(el.value, el.selectionStart);
    if (!found) dismissed = null;
    if (!found || found.start === dismissed) return close();
    const before = trigger.value;
    if (!before || before.start !== found.start || before.query !== found.query || before.heading !== found.heading) {
      active.value = 0;
    }
    trigger.value = found;
    if (tree.value === null) void loadTree();
    place(el, found.end);
  }

  async function choose(index: number) {
    const el = editor();
    const typed = trigger.value;
    const item = items.value[index];
    if (!el || !typed || !item) return;
    const r = linkReplacement(el.value, typed, linkMarkdown(item.note, item.heading));
    close();
    dismissed = null;
    if (!typeInto(el, r.from, r.to, r.insert)) {
      text.value = applyReplacement(el.value, r);
      await nextTick();
    }
    el.focus();
    el.setSelectionRange(r.caret, r.caret);
  }

  function move(by: number) {
    const count = items.value.length;
    if (count) active.value = (active.value + by + count) % count;
  }

  function onKeydown(e: KeyboardEvent) {
    if (!open.value || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const rows = items.value.length > 0;
    if (e.key === "Escape") {
      dismissed = trigger.value?.start ?? null;
      close();
    } else if (rows && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (rows && (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey))) {
      void choose(active.value);
    } else {
      return;
    }
    // Kept from the form (⌘S, the toolbar's keys) and from the page.
    e.preventDefault();
    e.stopPropagation();
  }

  // The caret moved without typing: keys that move it, and the mouse.
  function onKeyup(e: KeyboardEvent) {
    if (/^(Arrow(Left|Right)|Home|End|PageUp|PageDown)$/.test(e.key) || (!open.value && /^Arrow/.test(e.key))) refresh();
  }
  function onScroll() {
    const el = editor();
    if (el && trigger.value) place(el, trigger.value.end);
  }

  // What the textarea says about the list, for a screen reader.
  watchEffect(() => {
    const el = editor();
    if (!el) return;
    el.setAttribute("aria-autocomplete", "list");
    el.setAttribute("aria-expanded", String(open.value));
    if (open.value) el.setAttribute("aria-controls", listId);
    else el.removeAttribute("aria-controls");
    if (open.value && items.value.length) el.setAttribute("aria-activedescendant", `${listId}-${active.value}`);
    else el.removeAttribute("aria-activedescendant");
  });

  let attached: HTMLTextAreaElement | null = null;
  const onBlur = () => close();
  function attach() {
    const el = editor();
    if (!el || el === attached) return;
    detach();
    attached = el;
    el.addEventListener("input", refresh);
    el.addEventListener("click", refresh);
    el.addEventListener("keyup", onKeyup);
    el.addEventListener("keydown", onKeydown);
    el.addEventListener("blur", onBlur);
    el.addEventListener("scroll", onScroll, { passive: true });
  }
  function detach() {
    const el = attached;
    if (!el) return;
    el.removeEventListener("input", refresh);
    el.removeEventListener("click", refresh);
    el.removeEventListener("keyup", onKeyup);
    el.removeEventListener("keydown", onKeydown);
    el.removeEventListener("blur", onBlur);
    el.removeEventListener("scroll", onScroll);
    attached = null;
  }
  onMounted(() => void nextTick(attach));
  onBeforeUnmount(detach);

  return {
    listId,
    open,
    items,
    active,
    status,
    placement,
    /** The note whose headings are listed, for the list's caption. */
    target,
    choose,
    hover: (index: number) => {
      active.value = index;
    },
  };
}
