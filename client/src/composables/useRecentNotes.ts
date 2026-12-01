import { ref } from "vue";
import type { Router } from "vue-router";

// The notes opened lately, newest first: the quick switcher lists them before
// the rest, and so does `[[` before anything is typed. Kept in this browser's
// localStorage, which may be missing, full or refused (a private window,
// blocked site data): every access is guarded, and without it the list is
// simply this visit's.
//
// A note is remembered by the key it was opened at, its slug or its uuid;
// whoever lists them resolves the keys against the vault, so a note that is
// gone, or no longer readable, drops out on its own.

const STORAGE_KEY = "notes:recent";
const MAX = 20;

function read(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
}

function write(keys: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Not kept past this visit; the list in memory still works.
  }
}

const recent = ref<string[]>(read());

/** Put a note first in the list. */
export function rememberNote(key: string): void {
  if (!key) return;
  recent.value = [key, ...recent.value.filter((k) => k !== key)].slice(0, MAX);
  write(recent.value);
}

/** Remember every note page the router lands on; returns the unhook. */
export function trackRecentNotes(router: Router): () => void {
  return router.afterEach((to, _from, failure) => {
    if (failure || !to.matched.some((r) => r.path === "/:id")) return;
    rememberNote(String(to.params.id));
  });
}

export function useRecentNotes() {
  return { recent, rememberNote };
}
