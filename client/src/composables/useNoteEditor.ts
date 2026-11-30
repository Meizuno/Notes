import { ref } from "vue";
import { useRouter } from "vue-router";

import { api } from "../lib/api";
import { t } from "../lib/i18n";
import type { Language, Note } from "../lib/types";
import { useConfirm } from "./useConfirm";
import { useNoteForm } from "./useNoteForm";
import { useVault } from "./useVault";

// Client-side use-case for editing a single note. Holds the edit-specific
// concerns (view-mode toggle, delete-with-confirm) and drives the shared form
// state (useNoteForm) + the typed API (lib/api).
//
// The note is NOT fetched for viewing — the page renders it from its own
// fetch. We only fetch on startEdit, to populate the form.
//
// One version is edited at a time: the note as written, or its version in
// another language (`translating`). Folder, visibility and sharing are the
// note's, so only the note as written carries them.
export function useNoteEditor(id: string) {
  const form = useNoteForm();
  const { confirm } = useConfirm();
  const { refreshVault } = useVault();
  const router = useRouter();

  const editing = ref(false);
  const saving = ref(false);
  const loadingEdit = ref(false);
  /** The language of the version being edited, or null for the note itself. */
  const translating = ref<Language | null>(null);
  /** Whether that version is there yet — a new one has nothing to remove. */
  const versionExists = ref(false);

  /**
   * Open the editor on `note`'s version in `language`: the shown one unless
   * said. A version the note has not got yet starts from the original's text,
   * to be translated in place.
   */
  async function startEdit(note: Note, language: Language = note.language) {
    if (loadingEdit.value) return;
    loadingEdit.value = true;
    try {
      const original = note.original_language;
      const exists = note.languages.includes(language);
      form.populate(await api.getNote(id, exists ? language : original));
      translating.value = language === original ? null : language;
      versionExists.value = exists;
      editing.value = true;
    } finally {
      loadingEdit.value = false;
    }
  }

  // Returns the saved version so the page can refresh its view synchronously
  // (fresh content / updated_at / is_shared) without a second fetch.
  async function saveEdit(): Promise<Note | undefined> {
    if (!form.title.value.trim() || saving.value) return;
    saving.value = true;
    try {
      const updated = translating.value
        ? await api.saveTranslation(id, translating.value, form.toTranslationInput())
        : await api.updateNote(id, form.toUpdateInput());
      editing.value = false;
      // Title / folder / visibility may have changed — refresh the vault views.
      await refreshVault();
      return updated;
    } finally {
      saving.value = false;
    }
  }

  /** Remove the version being edited; returns the note as it now reads. */
  async function deleteTranslation(): Promise<Note | undefined> {
    const language = translating.value;
    if (!language) return;
    const ok = await confirm({
      title: t("note.deleteVersionTitle", { language: t(`languageIn.${language}`) }),
      description: t("note.deleteVersionDescription"),
      confirmLabel: t("confirm.delete"),
    });
    if (!ok) return;
    await api.deleteTranslation(id, language);
    editing.value = false;
    await refreshVault();
    return api.getNote(id);
  }

  async function deleteNote() {
    const ok = await confirm({
      title: t("note.deleteTitle"),
      description: t("note.deleteDescription"),
      confirmLabel: t("confirm.delete"),
    });
    if (!ok) return;
    await api.deleteNote(id);
    // Drop the note from the cached sidebar tree + home graph before leaving.
    await refreshVault();
    await router.push("/");
  }

  return {
    editing,
    title: form.title,
    folder: form.folder,
    description: form.description,
    content: form.content,
    visibility: form.visibility,
    isShared: form.isShared,
    language: form.language,
    tags: form.tags,
    status: form.status,
    translating,
    versionExists,
    saving,
    loadingEdit,
    startEdit,
    saveEdit,
    deleteTranslation,
    deleteNote,
  };
}
