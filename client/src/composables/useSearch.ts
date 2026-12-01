import { ref, watch } from "vue";

import { api } from "../lib/api";
import type { NoteListItem } from "../lib/types";

// Search across the notes the viewer may read: GET /api/notes?search=, which
// matches titles and content and answers with a snippet around the match.
// Shared app-wide, like useAuth: the sidebar's box and its results are one
// state, wherever the sidebar is drawn. The quick switcher searches the same
// way with a state of its own (createSearch), so typing there leaves the
// sidebar as it was.
//
// Debounced while typing. A newer query supersedes an older one still in
// flight, so results never land out of order.

const DEBOUNCE_MS = 200;
/** As many as a sidebar shows; the server caps a page at 100. */
const LIMIT = 30;

/** A search box's state: its query, and what the server found for it. */
export function createSearch(limit = LIMIT) {
  const query = ref("");
  const results = ref<NoteListItem[]>([]);
  const total = ref(0);
  const searching = ref(false);

  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function run(search: string, mine: number): Promise<void> {
    const found: NoteListItem[] = [];
    let count = 0;
    try {
      for await (const line of api.listNotes({ search, limit })) {
        if (mine !== generation) return;
        if ("meta" in line) count = line.meta.total;
        else found.push(line.item);
      }
    } catch {
      // Unreachable or refused: an empty result, said as such by the box.
      found.length = 0;
      count = 0;
    }
    if (mine !== generation) return;
    results.value = found;
    total.value = count;
    searching.value = false;
  }

  watch(query, (raw) => {
    const search = raw.trim();
    generation += 1;
    clearTimeout(timer);
    if (!search) {
      results.value = [];
      total.value = 0;
      searching.value = false;
      return;
    }
    searching.value = true;
    const mine = generation;
    timer = setTimeout(() => void run(search, mine), DEBOUNCE_MS);
  });

  const clear = () => {
    query.value = "";
  };
  return { query, results, total, searching, clear };
}

const sidebar = createSearch();
// Bumped by the "/" shortcut; whichever search box is on screen takes focus.
const focusTick = ref(0);

export function useSearch() {
  const requestFocus = () => {
    focusTick.value += 1;
  };
  /** The notes carrying a tag: a search for it, which the box then shows. */
  const searchTag = (tag: string) => {
    sidebar.query.value = `#${tag}`;
    requestFocus();
  };
  return { ...sidebar, focusTick, requestFocus, searchTag };
}
