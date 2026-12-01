import { computed, ref, shallowRef } from "vue";

import { api } from "../lib/api";
import { diffLines, foldUnchanged, type DiffRow } from "../lib/diff";
import { ApiError } from "../lib/http";
import { formatMoment, t } from "../lib/i18n";
import type { Language, Note, Revision, RevisionSummary } from "../lib/types";
import { useConfirm } from "./useConfirm";

// A note's history, for the panel that shows it (NoteHistory.vue): one
// version's kept states, the one picked compared with the note as it is now,
// and putting it back.
//
// Each state is how the version read before a change; who made the change
// and how — in the app, or through an API token — is said with it. Only
// whoever may edit the note may read it: for anybody else the server answers
// 404, which reads as "not allowed" here, not as a failure.
//
// Loaded only with the panel, which is loaded only when it is opened — so
// the diff code is fetched by nobody who never asks for a note's history.

export type HistoryState = "idle" | "loading" | "ready" | "failed" | "forbidden";

/** A field of the note that differs between the state picked and now. */
export interface FieldChange {
  field: "title" | "description" | "folder" | "tags" | "status" | "visibility";
  then: string;
  now: string;
  /** Whether a restore brings it back: never who may read the note. */
  restored: boolean;
}

/** Who made a change, as the list says it. */
export function authorOf(row: RevisionSummary): string {
  if (row.yours) return t("history.you");
  return row.author ?? t("history.someone");
}

function shown(value: string | null | undefined): string {
  return value ? value : t("history.none");
}

/**
 * How the note's own fields differ between a kept state and now — the title
 * and description of any version, and for the note as written its folder,
 * tags, status and visibility. The text is the diff's.
 */
export function fieldChanges(revision: Revision, note: Note): FieldChange[] {
  const changes: FieldChange[] = [];
  const add = (field: FieldChange["field"], then: string, now: string, restored = true) => {
    if (then !== now) changes.push({ field, then, now, restored });
  };
  add("title", revision.title, note.title);
  add("description", shown(revision.description), shown(note.description));
  if (!revision.original) return changes;
  add("folder", shown(revision.folder), shown(note.folder));
  const tags = (list: string[] | null) => shown((list ?? []).map((tag) => `#${tag}`).join(" "));
  add("tags", tags(revision.tags), tags(note.tags));
  const status = (value: string | null) => (value ? t(`status.${value}`) : t("history.none"));
  add("status", status(revision.status), status(note.status));
  const visibility = (value: string | null) => (value ? t(`visibility.${value}.label`) : t("history.none"));
  add("visibility", visibility(revision.visibility), visibility(note.visibility), false);
  return changes;
}

/**
 * `id` is the note's key; `current` the version shown on the page, which a
 * kept state is compared with, and whose history is listed.
 */
export function useNoteHistory(id: string, current: () => Note | null) {
  const { confirm } = useConfirm();

  const state = ref<HistoryState>("idle");
  const revisions = ref<RevisionSummary[]>([]);
  const selectedId = ref<number | null>(null);
  const selected = shallowRef<Revision | null>(null);
  const loadingRevision = ref(false);
  const restoring = ref(false);

  // A kept state never changes: once read, it is read again from here.
  const cache = new Map<number, Revision>();
  // Only the latest answer counts, whichever arrives first.
  let listAsked = 0;
  let revisionAsked = 0;

  async function load(language: Language = current()?.language ?? "en") {
    const ask = ++listAsked;
    state.value = "loading";
    try {
      const rows = await api.listRevisions(id, language);
      if (ask !== listAsked) return;
      revisions.value = rows;
      state.value = "ready";
    } catch (e) {
      if (ask !== listAsked) return;
      revisions.value = [];
      state.value = e instanceof ApiError && e.status === 404 ? "forbidden" : "failed";
    }
  }

  async function select(revision: number | null) {
    const ask = ++revisionAsked;
    selectedId.value = revision;
    if (revision === null) {
      selected.value = null;
      loadingRevision.value = false;
      return;
    }
    const known = cache.get(revision);
    if (known) {
      selected.value = known;
      loadingRevision.value = false;
      return;
    }
    selected.value = null;
    loadingRevision.value = true;
    try {
      const found = await api.getRevision(id, revision);
      cache.set(revision, found);
      if (ask === revisionAsked) selected.value = found;
    } catch {
      if (ask === revisionAsked) selectedId.value = null;
    } finally {
      if (ask === revisionAsked) loadingRevision.value = false;
    }
  }

  /** The state picked, line by line against the text now; empty when they are the same. */
  const rows = computed<DiffRow[]>(() => {
    const note = current();
    if (!selected.value || !note) return [];
    return foldUnchanged(diffLines(selected.value.content, note.content));
  });

  const fields = computed<FieldChange[]>(() => {
    const note = current();
    return selected.value && note ? fieldChanges(selected.value, note) : [];
  });

  /**
   * Put the state picked back, once the reader has confirmed it. Answers
   * with the note as it now reads, after listing the history again — the
   * restore kept what it replaced, so it can be undone from there. Throws
   * what the server said when it could not be done.
   */
  async function restore(): Promise<Note | undefined> {
    const revision = selected.value;
    if (!revision || restoring.value) return;
    const ok = await confirm({
      title: t("history.restoreTitle"),
      description: t("history.restoreDescription", { when: formatMoment(revision.created_at) }),
      confirmLabel: t("history.restore"),
      confirmColor: "primary",
    });
    if (!ok) return;
    restoring.value = true;
    try {
      const note = await api.restoreRevision(id, revision.id);
      await select(null);
      await load(note.language);
      return note;
    } finally {
      restoring.value = false;
    }
  }

  return { state, revisions, selectedId, selected, loadingRevision, restoring, rows, fields, load, select, restore };
}
