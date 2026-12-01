<script setup lang="ts">
// The note's "more" menu: take it out of the app. The version being read as
// a Markdown file, the page through the browser's print dialog ("Save as
// PDF" there), and — for somebody signed in — the folder it is in, or any
// folder above that, as a zip of Markdown files. The work is useExport's.
import type { DropdownMenuItem } from "@nuxt/ui";
import { computed } from "vue";

import { useAuth } from "../composables/useAuth";
import { useExport } from "../composables/useExport";
import { t } from "../lib/i18n";
import type { Note } from "../lib/types";

const props = defineProps<{ note: Note }>();

const { loggedIn } = useAuth();
const { downloadNote, print, exportFolder } = useExport();

/** The note's folder and those above it, the nearest first. */
const folders = computed(() => {
  const parts = (props.note.folder ?? "").split("/").filter(Boolean);
  return parts.map((_, i) => parts.slice(0, parts.length - i).join("/"));
});

const items = computed(() => {
  const groups: DropdownMenuItem[][] = [
    [
      {
        label: t("export.markdown"),
        icon: "i-lucide-file-down",
        onSelect: () => downloadNote(props.note),
      },
      {
        label: t("export.print"),
        icon: "i-lucide-printer",
        // After the menu has closed, so the page is printed without it.
        onSelect: () => void setTimeout(print, 0),
      },
    ],
  ];
  if (loggedIn.value && folders.value.length) {
    groups.push([
      {
        label: t("export.folder"),
        icon: "i-lucide-folder-down",
        children: folders.value.map((folder) => ({
          label: folder,
          icon: "i-lucide-folder",
          onSelect: () => exportFolder(folder),
        })),
      },
    ]);
  }
  return groups;
});
</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'end' }" :ui="{ content: 'min-w-52' }">
    <UButton icon="i-lucide-ellipsis" variant="soft" color="neutral" :aria-label="t('export.menu')" />
  </UDropdownMenu>
</template>
