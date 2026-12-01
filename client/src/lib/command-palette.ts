import type { CommandPaletteGroup, CommandPaletteItem } from "@nuxt/ui";

import { fold, rankByTitle } from "./note-match";
import { plainSnippet } from "./search-marks";
import type { NoteListItem, TreeNote } from "./types";

// The quick switcher's commands, assembled from what it knows: the vault's
// notes by title (the sidebar's tree), the notes the search API found the
// words in, the notes opened lately, and the app's actions. Pure, so what
// the palette offers is a unit test; QuickSwitcher.vue draws it with Nuxt
// UI's UCommandPalette, which is told not to filter (every group is
// filtered here, the same way the `[[` list is).

/** Something the palette can do, other than open a note. */
export interface PaletteAction {
  id: string;
  label: string;
  icon: string;
  /** Other words it is found by: a language's own name, say. */
  keywords?: readonly string[];
  kbds?: string[];
  /** The one in effect, among its siblings (the current language). */
  active?: boolean;
  onSelect?: () => void;
  /** A step further in: the languages under "Language". */
  children?: readonly PaletteAction[];
}

/** A row of the palette. A note's carries the letters its title matched. */
export interface PaletteItem extends CommandPaletteItem {
  hits?: number[];
}

/** The rows' icons: named in the component, where the icon bundle is
 *  gathered from. */
export interface PaletteIcons {
  note: string;
  recent: string;
  text: string;
}

/** The palette's own words, in the reader's language. */
export interface PaletteWords {
  recent: string;
  notes: string;
  content: string;
  actions: string;
  searching: string;
}

export interface PaletteInput {
  query: string;
  /** Every note the reader may see (the tree). */
  notes: readonly TreeNote[];
  /** Keys of the notes opened lately, newest first (useRecentNotes). */
  recent: readonly string[];
  /** What the search API found the query's words in. */
  found: readonly NoteListItem[];
  /** The search API has not answered this query yet. */
  searching: boolean;
  actions: readonly PaletteAction[];
  /** Go to a note. */
  open: (note: { id: string; slug: string }) => void;
  words: PaletteWords;
  icons: PaletteIcons;
}

/** With nothing typed, this many of the notes opened lately. */
export const RECENT_SHOWN = 6;
/** Notes matched by title. */
export const TITLES_SHOWN = 8;
/** Notes found by their text. */
export const FOUND_SHOWN = 6;

/** The notes opened lately, as notes of the vault, newest first. */
export function recentNotes(notes: readonly TreeNote[], recent: readonly string[]): TreeNote[] {
  const byKey = new Map<string, TreeNote>();
  for (const note of notes) {
    byKey.set(note.slug, note);
    byKey.set(note.id.toLowerCase(), note);
  }
  const seen = new Set<string>();
  const found: TreeNote[] = [];
  for (const key of recent) {
    const note = byKey.get(key) ?? byKey.get(key.toLowerCase());
    if (!note || seen.has(note.id)) continue;
    seen.add(note.id);
    found.push(note);
  }
  return found;
}

function noteItem(note: TreeNote, input: PaletteInput, recent: boolean, hits: number[] = []): PaletteItem {
  const { open, icons } = input;
  return {
    id: `note:${note.id}`,
    label: note.title,
    suffix: note.folder ?? undefined,
    icon: recent ? icons.recent : icons.note,
    hits,
    onSelect: () => open(note),
  };
}

function actionItem(action: PaletteAction): PaletteItem {
  return {
    id: `action:${action.id}`,
    label: action.label,
    icon: action.icon,
    kbds: action.kbds,
    active: action.active,
    onSelect: action.onSelect,
    children: action.children?.map(actionItem),
  };
}

const matches = (action: PaletteAction, wanted: string) =>
  [action.label, ...(action.keywords ?? [])].some((word) => fold(word).includes(wanted));

/** The actions the query names: an action by its words, or one of its
 *  children by theirs, brought up a level. */
function matchingActions(actions: readonly PaletteAction[], query: string): PaletteItem[] {
  const wanted = fold(query.trim());
  if (!wanted) return actions.map(actionItem);
  const found: PaletteItem[] = [];
  for (const action of actions) {
    if (matches(action, wanted) && !action.children?.some((child) => matches(child, wanted))) {
      found.push(actionItem(action));
      continue;
    }
    for (const child of action.children ?? []) {
      if (matches(child, wanted)) found.push(actionItem({ ...child, label: `${action.label}: ${child.label}` }));
    }
  }
  return found;
}

/**
 * The palette's groups, in order: the notes (by title, those opened lately
 * first — or, with nothing typed, just those), the notes found by their
 * text and not by their title, and the actions. Empty groups are left out.
 */
export function paletteGroups(input: PaletteInput): CommandPaletteGroup<PaletteItem>[] {
  const { query, notes, open, words } = input;
  const recent = recentNotes(notes, input.recent);
  const recency = new Map(recent.map((note, i) => [note.id, i]));
  const groups: CommandPaletteGroup<PaletteItem>[] = [];

  let titled: PaletteItem[];
  if (!query.trim()) {
    titled = recent.slice(0, RECENT_SHOWN).map((note) => noteItem(note, input, true));
  } else {
    const ranked = rankByTitle(notes, query, TITLES_SHOWN * 3);
    // Stable: among the matches, the ones opened lately lead, newest first.
    ranked.sort((a, b) => (recency.get(a.item.id) ?? Infinity) - (recency.get(b.item.id) ?? Infinity));
    titled = ranked
      .slice(0, TITLES_SHOWN)
      .map(({ item, hits }) => noteItem(item, input, recency.has(item.id), hits));
  }
  if (titled.length) {
    groups.push({
      id: "notes",
      label: query.trim() ? words.notes : words.recent,
      slot: "note",
      items: titled,
      ignoreFilter: true,
    });
  }

  if (query.trim()) {
    const shown = new Set(titled.map((item) => item.id));
    const slugs = new Map(notes.map((note) => [note.id, note.slug]));
    const found = input.found
      .filter((hit) => !shown.has(`note:${hit.id}`))
      .slice(0, FOUND_SHOWN)
      .map<PaletteItem>((hit) => ({
        id: `text:${hit.id}`,
        label: hit.title,
        suffix: hit.folder ?? undefined,
        description: hit.snippet ? plainSnippet(hit.snippet) : undefined,
        icon: input.icons.text,
        onSelect: () => open({ id: hit.id, slug: slugs.get(hit.id) ?? hit.id }),
      }));
    if (!found.length && input.searching) {
      found.push({ id: "text:searching", label: words.searching, loading: true, disabled: true });
    }
    if (found.length) groups.push({ id: "content", label: words.content, items: found, ignoreFilter: true });
  }

  const actions = matchingActions(input.actions, query);
  if (actions.length) groups.push({ id: "actions", label: words.actions, items: actions, ignoreFilter: true });
  return groups;
}
