import { ref } from "vue";

import { currentLocale } from "../lib/i18n";
import type {
  CreateNoteInput,
  Language,
  Note,
  NoteStatus,
  TranslationInput,
  UpdateNoteInput,
  Visibility,
} from "../lib/types";

// Shared create/edit form state: the form fields, a populate() for the edit
// path, and typed body builders. Both the create page and the edit composable
// use this so the field refs and the request body exist exactly once. The
// empty-string → null collapse here is the single client-side copy (the server
// also collapses — belt and suspenders).
export function useNoteForm() {
  const title = ref("");
  const folder = ref("");
  const description = ref("");
  const content = ref("");
  const visibility = ref<Visibility>("PROTECTED");
  const isShared = ref(false);
  // The language the note is written in. A new one is in the interface's
  // until the writer says otherwise.
  const language = ref<Language>(currentLocale());
  const tags = ref<string[]>([]);
  const status = ref<NoteStatus | null>(null);

  function populate(
    note: Pick<
      Note,
      | "title"
      | "folder"
      | "description"
      | "content"
      | "visibility"
      | "is_shared"
      | "original_language"
      | "tags"
      | "status"
    >,
  ) {
    title.value = note.title;
    folder.value = note.folder ?? "";
    description.value = note.description ?? "";
    content.value = note.content;
    visibility.value = note.visibility;
    isShared.value = note.is_shared;
    language.value = note.original_language;
    tags.value = [...note.tags];
    status.value = note.status;
  }

  // One body literal, reused for create and update — their shapes coincide
  // here since the form always supplies every field.
  const body = () => ({
    title: title.value,
    content: content.value,
    folder: folder.value.trim() || null,
    description: description.value.trim() || null,
    visibility: visibility.value,
    is_shared: isShared.value,
    language: language.value,
    tags: tags.value,
    status: status.value,
  });

  const toCreateInput = (): CreateNoteInput => body();
  const toUpdateInput = (): UpdateNoteInput => body();
  /** A version in another language carries only its own words. */
  const toTranslationInput = (): TranslationInput => ({
    title: title.value,
    content: content.value,
    description: description.value.trim() || null,
  });

  return {
    title,
    folder,
    description,
    content,
    visibility,
    isShared,
    language,
    tags,
    status,
    populate,
    toCreateInput,
    toUpdateInput,
    toTranslationInput,
  };
}
