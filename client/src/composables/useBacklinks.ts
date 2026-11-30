import { shallowRef } from "vue";

import { api } from "../lib/api";
import type { Backlink } from "../lib/types";

/**
 * The "Linked from" list under a note: the notes that link to it, by title,
 * each titled in the interface's language — so it is asked for again when
 * that changes. Only the latest answer is kept: a quick change of language
 * must not leave the list in the one before.
 */
export function useBacklinks(key: string) {
  const backlinks = shallowRef<Backlink[]>([]);
  let latest = 0;

  async function loadBacklinks() {
    const asked = ++latest;
    try {
      const found = await api.getBacklinks(key);
      if (asked === latest) backlinks.value = found;
    } catch {
      // The list is an aside: without it the note is still whole, so a
      // failure keeps what was shown rather than saying so.
    }
  }

  return { backlinks, loadBacklinks };
}
