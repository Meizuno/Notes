import { computed, onMounted, ref } from "vue";

import { linkedKeys, localGraph } from "../lib/local-graph";
import type { Backlink, Note } from "../lib/types";
import { useVault } from "./useVault";

// The "Graph" block under a note (NoteGraph): its neighbours, from the note's
// own links and its backlinks (lib/local-graph.ts), and whether the block is
// open. Closed until opened, so the drawing — d3 and all — is fetched only
// for a reader who wants it; the choice is remembered in this browser's
// localStorage, every access guarded.

const STORAGE_KEY = "notes:local-graph";

function readOpen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "open";
  } catch {
    return false;
  }
}

export function useNoteGraph(note: () => Note | null, backlinks: () => readonly Backlink[]) {
  const { tree, loadTree } = useVault();
  onMounted(() => void loadTree());

  const outgoing = computed(() => {
    const shown = note();
    return shown ? linkedKeys(shown.content) : [];
  });
  const graph = computed(() => {
    const shown = note();
    return shown ? localGraph(shown, outgoing.value, backlinks(), tree.value ?? []) : { nodes: [], edges: [] };
  });
  /** How many notes are beside it; none, and there is no block. */
  const neighbours = computed(() => Math.max(0, graph.value.nodes.length - 1));

  const open = ref(readOpen());
  function toggle() {
    open.value = !open.value;
    try {
      localStorage.setItem(STORAGE_KEY, open.value ? "open" : "closed");
    } catch {
      // Remembered for this page only.
    }
  }

  return { graph, neighbours, open, toggle };
}
