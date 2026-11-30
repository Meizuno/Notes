<script setup lang="ts">
// "On this page" where there is no room beside the note: a small button at
// the top of it that opens the outline in a popover. Choosing an entry closes
// the popover and passes the entry on (useToc jumps to it). A class given to
// this component lands on the button (UPopover hands its own to its trigger).
import { ref } from "vue";

import { t } from "../lib/i18n";
import type { TocEntry } from "../lib/toc";
import NoteToc from "./NoteToc.vue";

defineProps<{
  entries: TocEntry[];
  /** The section index of the entry being read. */
  current: number | null;
}>();
const emit = defineEmits<{ go: [entry: TocEntry] }>();

const open = ref(false);
// A closing popover gives the focus back to its button. After a jump the
// focus belongs on the heading jumped to (useToc puts it there), so the
// popover is told not to, that once.
let jumping = false;

function onGo(entry: TocEntry) {
  jumping = true;
  open.value = false;
  emit("go", entry);
}

function onCloseAutoFocus(e: Event) {
  if (!jumping) return;
  jumping = false;
  e.preventDefault();
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'end', onCloseAutoFocus }"
    :ui="{ content: 'flex max-h-[min(28rem,70dvh)] w-[min(20rem,calc(100vw-2rem))] flex-col p-2' }"
  >
    <UButton
      size="xs"
      color="neutral"
      variant="soft"
      icon="i-lucide-list"
      :label="t('toc.title')"
    />
    <template #content>
      <NoteToc :entries="entries" :current="current" class="pt-1.5" @go="onGo" />
    </template>
  </UPopover>
</template>
