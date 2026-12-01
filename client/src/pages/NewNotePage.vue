<script setup lang="ts">
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";

import NoteForm from "../components/NoteForm.vue";
import TemplatePicker from "../components/TemplatePicker.vue";
import { useNoteForm } from "../composables/useNoteForm";
import { useNoteTemplate } from "../composables/useNoteTemplate";
import { useVault } from "../composables/useVault";
import { api } from "../lib/api";
import { setHead } from "../lib/head";
import { t } from "../lib/i18n";

const route = useRoute();
const router = useRouter();
const { refreshVault } = useVault();
const { title, folder, description, content, visibility, isShared, language, tags, status, toCreateInput } =
  useNoteForm();

setHead({ title: "Notes" });

// Pre-fill from query params:
//   ?title=Foo  — entry point for "create note with this title".
//   ?folder=A/B — "new note in this folder" entry points.
title.value = String(route.query.title ?? "");
folder.value = String(route.query.folder ?? "");

// Blank by default; a template fills the form (useNoteTemplate).
const {
  selected: templateChoice,
  options: templateOptions,
  applying: applyingTemplate,
} = useNoteTemplate({ title, folder, content, tags });

const saving = ref(false);

async function save() {
  if (!title.value.trim() || saving.value) return;
  saving.value = true;
  try {
    const note = await api.createNote(toCreateInput());
    // Surface the new note in the cached sidebar tree + home graph.
    await refreshVault();
    await router.push(`/${note.slug}`);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div>
    <NoteForm
      v-model:title="title"
      v-model:folder="folder"
      v-model:description="description"
      v-model:content="content"
      v-model:visibility="visibility"
      v-model:shared="isShared"
      v-model:language="language"
      v-model:tags="tags"
      v-model:status="status"
      :saving="saving"
      :submit-label="t('editor.saveNote')"
      @submit="save"
      @cancel="router.push('/')"
    >
      <template #template>
        <TemplatePicker v-model="templateChoice" :options="templateOptions" :loading="applyingTemplate" />
      </template>
    </NoteForm>
  </div>
</template>
