import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from "vue";
import { useRoute, useRouter } from "vue-router";

import { currentEntry, TOC_MIN_ENTRIES, type TocEntry } from "../lib/toc";

// "On this page" for the note view: the note's outline, the entry being read,
// and the jump to a heading. The outline arrives from NoteContent, which
// lexed the note it drew (lib/toc.ts's noteOutline); the rules are lib/toc.ts's,
// the measuring and scrolling are here.
//
// The entry being read is a scroll spy rather than an IntersectionObserver.
// It needs the last heading above a line, and an observer only says when a
// heading crosses one: a fast scroll or a jump can carry a heading across
// without it ever being seen there. Instead, at most once a frame while the
// window scrolls, every heading's top is read — reads only, nothing written
// between them, so no layout is forced — and the current entry is written
// only when it changes. A long note has a few dozen headings: well under a
// millisecond a frame.

interface Options {
  /** The element the note's body is drawn in (NoteContent's sections mark their headings with data-section). */
  root: Ref<HTMLElement | null>;
  /**
   * Show these sections open for this view, without touching the note
   * (NoteContent's reveal). True when any of them was folded.
   */
  reveal: (sections: number[]) => boolean;
}

// A heading inside a folded section is laid out, but not seen.
const FOLDED = ".kb-fold-block.is-folded";

// The longest a jump waits for folded sections to open before it scrolls.
const SETTLE_CAP_MS = 600;

export function useToc({ root, reveal }: Options) {
  const route = useRoute();
  const router = useRouter();

  const entries = shallowRef<TocEntry[]>([]);
  /** Long enough a note to list: the panel and the menu are drawn only then. */
  const shown = computed(() => entries.value.length >= TOC_MIN_ENTRIES);
  /** The section index of the entry being read; null above the first heading. */
  const current = ref<number | null>(null);

  // The heading jumped to stays the current one until the reader scrolls on
  // their own: a short section at the end of a note can never reach the
  // reading line, and the smooth scroll would light up every entry it passes.
  let pinned: number | null = null;
  let frame = 0;
  let margin: number | null = null;
  let elements = new Map<number, HTMLElement>();
  // The address's #heading is honoured once, for the first outline only: a
  // save remounts the note and says its outline again, and that is no reason
  // to scroll the reader away.
  let arrived = false;

  function headingElement(index: number): HTMLElement | null {
    const cached = elements.get(index);
    if (cached?.isConnected) return cached;
    const box = root.value;
    if (!box) return null;
    elements = new Map(
      Array.from(box.querySelectorAll<HTMLElement>("[data-section]"), (el) => [Number(el.dataset.section), el]),
    );
    return elements.get(index) ?? null;
  }

  /** The heading's scroll-margin-top (main.css): where a jump leaves it. */
  function scrollMargin(el: HTMLElement): number {
    margin ??= parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    return margin;
  }

  function measure() {
    frame = 0;
    if (!root.value || !shown.value) return;
    if (pinned !== null) {
      current.value = pinned;
      return;
    }
    const list = entries.value;
    const tops: (number | null)[] = [];
    let first: HTMLElement | null = null;
    for (const entry of list) {
      const el = headingElement(entry.index);
      const seen = !!el && !el.closest(FOLDED);
      if (seen) first ??= el;
      tops.push(seen ? el.getBoundingClientRect().top : null);
    }
    if (!first) return;
    const view = window.innerHeight;
    const scrolled = window.scrollY;
    const atEnd = scrolled > 0 && view + scrolled >= document.documentElement.scrollHeight - 2;
    // A fifth of the way down what the header leaves: where the eye is when
    // a section has begun.
    const i = currentEntry(tops, { line: scrollMargin(first) + view / 5, end: atEnd ? view : null });
    const next = i < 0 ? null : list[i]!.index;
    if (current.value !== next) current.value = next;
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure);
  }

  function onResize() {
    margin = null; // the rem scale follows the viewport
    schedule();
  }

  function unpin() {
    if (pinned === null) return;
    pinned = null;
    schedule();
  }

  /** Bring a heading to the top, under the header; null when it is not drawn. */
  function align(index: number, behavior: ScrollBehavior): HTMLElement | null {
    const el = headingElement(index);
    if (!el) return null;
    // The window, not scrollIntoView: that would also scroll the fold
    // wrappers, which clip their content (overflow: hidden) and so are
    // scroll containers of their own.
    window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - scrollMargin(el), behavior });
    return el;
  }

  // Folds opening and closing, Shiki and charts arriving, images loading: the
  // headings move without the window scrolling. A heading jumped to would be
  // pushed out of sight by what arrives above it — a note opened at #links
  // under seven charts landed a screen short — so until the reader scrolls
  // on their own, the window follows it.
  function onContentResize() {
    if (pinned !== null) align(pinned, "auto");
    schedule();
  }
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(onContentResize) : null;
  watch(
    root,
    (el, old) => {
      if (old) resize?.unobserve(old);
      if (el) resize?.observe(el);
      elements = new Map();
      schedule();
    },
    { flush: "post" },
  );

  /** The note's outline, said by NoteContent each time it draws the note. */
  function setOutline(list: TocEntry[]) {
    entries.value = list;
    elements = new Map();
    pinned = null;
    schedule();
    if (arrived) return;
    arrived = true;
    const id = route.hash.slice(1);
    const entry = id ? list.find((e) => e.id === id) : undefined;
    if (entry) void go(entry, "auto");
  }

  /**
   * Take the reader to an entry's heading: open the sections that hide it,
   * scroll it to the top, give it the focus, and say it in the address.
   */
  async function go(entry: TocEntry, behavior?: ScrollBehavior) {
    const unfolding = reveal(entry.within);
    await nextTick();
    // Scroll only once the sections have opened. Until then the page may
    // not yet be long enough to bring the heading to the top, and the
    // scroll would stop short.
    if (unfolding) await settle(root.value);
    if (!headingElement(entry.index)) return;
    pinned = entry.index;
    current.value = entry.index;
    const el = align(entry.index, behavior ?? (prefersReducedMotion() ? "auto" : "smooth"));
    if (!el) return;
    // A keyboard reader carries on from the heading, as after following a
    // link to it. The heading's wrapper is its fold toggle, and focusable.
    el.focus({ preventScroll: true });
    // Same path, so the router's scrollBehavior leaves the window alone; a
    // replace, so the back button does not step through the headings.
    const hash = `#${entry.id}`;
    if (route.hash !== hash) void router.replace({ query: route.query, hash });
  }

  const USER_SCROLL = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
  onMounted(() => {
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    for (const type of USER_SCROLL) window.addEventListener(type, unpin, { passive: true });
  });
  onBeforeUnmount(() => {
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", onResize);
    for (const type of USER_SCROLL) window.removeEventListener(type, unpin);
    resize?.disconnect();
    cancelAnimationFrame(frame);
  });

  return { entries, shown, current, setOutline, go };
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Resolves once the transitions running inside `el` — sections unfolding —
 * have finished, or after SETTLE_CAP_MS. Asking for them flushes the style
 * change that starts them, so they are there to wait for.
 */
async function settle(el: HTMLElement | null): Promise<void> {
  if (!el || typeof el.getAnimations !== "function") return;
  const running = el
    .getAnimations({ subtree: true })
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity))
    .map((a) => a.finished.catch(() => undefined));
  if (!running.length) return;
  await Promise.race([Promise.all(running), new Promise((resolve) => setTimeout(resolve, SETTLE_CAP_MS))]);
}
