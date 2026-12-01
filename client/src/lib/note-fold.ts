import type { InjectionKey } from "vue";
import type { Token } from "marked";

// Shared types + injection key for the note fold tree. NoteContent provides
// the context; the recursive NoteSection injects it, so toggle/collapsed state
// and the renderer don't have to thread through every level.

export type NoteFoldApi = {
  // Whether the heading at this document-order index is collapsed.
  isCollapsed: (index: number) => boolean;
  // Toggle that heading's fold (writes the source marker + persists).
  toggle: (index: number) => void;
  // Render a slice of top-level blocks to HTML — the MDCRenderer of the Nuxt
  // app's `rootOf`. Reactive: it re-renders once the highlighter has loaded.
  render: (blocks: Token[]) => string;
};

export const NOTE_FOLD_KEY: InjectionKey<NoteFoldApi> = Symbol("note-fold");

/**
 * The sections (their document-order indices) whose folds hold `el`, from
 * the innermost out to `root` — what has to be open for it to be seen.
 * NoteSection marks each fold with its section's index (data-fold).
 */
export function foldsAround(el: Element, root: Element): number[] {
  const found: number[] = [];
  for (let at = el.parentElement; at && at !== root; at = at.parentElement) {
    const index = at instanceof HTMLElement ? at.dataset.fold : undefined;
    if (index !== undefined) found.push(Number(index));
  }
  return found;
}

// The longest a jump waits for folded sections to open before it scrolls.
const SETTLE_CAP_MS = 600;

/**
 * Resolves once the transitions running inside `el` — sections unfolding —
 * have finished, or after SETTLE_CAP_MS. Asking for them flushes the style
 * change that starts them, so they are there to wait for.
 */
export async function foldsSettled(el: HTMLElement | null): Promise<void> {
  if (!el || typeof el.getAnimations !== "function") return;
  const running = el
    .getAnimations({ subtree: true })
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity))
    .map((a) => a.finished.catch(() => undefined));
  if (!running.length) return;
  await Promise.race([Promise.all(running), new Promise((resolve) => setTimeout(resolve, SETTLE_CAP_MS))]);
}
