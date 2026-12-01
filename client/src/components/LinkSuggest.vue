<script setup lang="ts">
// The `[[` list in the editor (useLinkSuggest): each note with its folder
// dimmed, or each heading of the note being linked to, the typed letters
// marked. A listbox the textarea controls — it never takes the focus, so
// a press on a row is kept from blurring the textarea, and a click chooses.
// Titles are a note's words: drawn as text, never as HTML.
import { computed } from "vue";

import type { LinkSuggestion, SuggestPlacement } from "../composables/useLinkSuggest";
import { t } from "../lib/i18n";
import { titleRuns } from "../lib/note-match";

const props = defineProps<{
  id: string;
  items: LinkSuggestion[];
  active: number;
  placement: SuggestPlacement;
  status: "loading" | "noHeadings" | "noMatch" | null;
  /** Listing this note's headings, when it is one's. */
  headingsOf: string | null;
}>();

const emit = defineEmits<{
  choose: [index: number];
  hover: [index: number];
}>();

const style = computed(() => {
  const p = props.placement;
  return {
    top: `${p.top}px`,
    left: p.docked ? "0.5rem" : `${p.left}px`,
    right: p.docked ? "0.5rem" : undefined,
    transform: p.above ? "translateY(-100%)" : undefined,
    maxHeight: `${p.maxHeight}px`,
  };
});
</script>

<template>
  <div
    class="absolute z-50 flex flex-col overflow-hidden rounded-(--radius-box) bg-default shadow-xl ring ring-default/60"
    :class="placement.docked ? '' : 'w-80'"
    :style="style"
    @mousedown.prevent
  >
    <p v-if="headingsOf" class="truncate border-b border-default/60 px-3 py-1.5 text-xs font-bold text-muted">
      {{ t("linkSuggest.headingsIn", { title: headingsOf }) }}
    </p>
    <ul
      :id="id"
      role="listbox"
      :aria-label="t('linkSuggest.label')"
      class="min-h-0 flex-1 overflow-y-auto p-1"
    >
      <li
        v-for="(item, i) in items"
        :id="`${id}-${i}`"
        :key="item.key"
        role="option"
        :aria-selected="i === active"
        class="flex cursor-pointer items-baseline gap-2 rounded-(--radius-chip) px-2 py-1.5 text-sm"
        :class="i === active ? 'bg-elevated text-highlighted' : 'text-default'"
        :style="item.kind === 'heading' ? { paddingInlineStart: `${0.5 + Math.max(0, item.depth - 1) * 0.75}rem` } : undefined"
        @mousemove="i !== active && emit('hover', i)"
        @click="emit('choose', i)"
      >
        <UIcon
          :name="item.kind === 'heading' ? 'i-lucide-hash' : 'i-lucide-file-text'"
          class="size-3.5 shrink-0 self-center text-dimmed"
        />
        <span class="min-w-0 truncate font-semibold">
          <template v-for="(run, r) in titleRuns(item.label, item.hits)" :key="r">
            <mark v-if="run.hit" class="rounded-sm bg-primary/15 text-inherit">{{ run.text }}</mark>
            <template v-else>{{ run.text }}</template>
          </template>
        </span>
        <span v-if="item.folder" class="ml-auto max-w-[45%] shrink-0 truncate text-xs text-dimmed">
          {{ item.folder }}
        </span>
      </li>
    </ul>
    <p v-if="status" class="px-3 py-2 text-sm text-muted" role="status">{{ t(`linkSuggest.${status}`) }}</p>
    <p
      v-if="items.length && !placement.docked"
      class="flex items-center gap-1.5 border-t border-default/60 px-3 py-1.5 text-[0.7rem] text-dimmed"
    >
      <UKbd value="↑" size="sm" /><UKbd value="↓" size="sm" />
      <span class="me-1.5">{{ t("linkSuggest.move") }}</span>
      <UKbd value="enter" size="sm" />
      <span class="me-1.5">{{ t("linkSuggest.link") }}</span>
      <UKbd value="esc" size="sm" />
      <span>{{ t("linkSuggest.close") }}</span>
    </p>
  </div>
</template>
