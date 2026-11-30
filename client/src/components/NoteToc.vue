<script setup lang="ts">
// "On this page": a note's outline as links to its headings, the one being
// read marked. Drawn beside the note on wide screens and in NoteTocMenu's
// popover on narrow ones; useToc does the scrolling, this only says which
// entry was chosen.
import { computed, nextTick, onMounted, ref, watch } from "vue";

import { t } from "../lib/i18n";
import { nestOutline, type TocEntry } from "../lib/toc";

const props = defineProps<{
  entries: TocEntry[];
  /** The section index of the entry being read. */
  current: number | null;
}>();
const emit = defineEmits<{ go: [entry: TocEntry] }>();

const groups = computed(() => nestOutline(props.entries));
const list = ref<HTMLElement | null>(null);

// A plain click jumps in the page; a click that asks for a new tab or window
// gets the browser's own behaviour, the href being the heading's anchor.
function onClick(e: MouseEvent, entry: TocEntry) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  emit("go", entry);
}

// The outline of a long note scrolls on its own; the entry being read is
// kept in sight there, without moving the page.
function keepCurrentInSight() {
  const box = list.value;
  const link = box?.querySelector<HTMLElement>("[aria-current]");
  if (!box || !link || box.scrollHeight <= box.clientHeight) return;
  const top = link.offsetTop;
  const bottom = top + link.offsetHeight;
  if (top < box.scrollTop) box.scrollTop = top - 8;
  else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 8;
}
watch(() => props.current, () => void nextTick(keepCurrentInSight));
onMounted(keepCurrentInSight);

const entryClass = (entry: TocEntry) => [
  // Roomier under a finger than under a mouse pointer.
  "block rounded-(--radius-chip) px-2.5 py-1 text-sm leading-snug break-words outline-none transition-colors pointer-coarse:py-2",
  "focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset",
  entry.index === props.current
    ? "bg-primary/10 font-bold text-primary"
    : "text-muted hover:bg-elevated hover:text-highlighted focus-visible:text-highlighted",
];
</script>

<template>
  <nav class="flex min-h-0 flex-col" :aria-label="t('toc.title')">
    <!-- The nav is labelled already; this is the same words for the eye. -->
    <p class="shrink-0 px-2.5 pb-1.5 text-xs font-extrabold tracking-wide text-muted uppercase" aria-hidden="true">
      {{ t("toc.title") }}
    </p>
    <div ref="list" class="relative min-h-0 overflow-y-auto overscroll-contain">
      <ul class="space-y-0.5">
        <li v-for="group in groups" :key="group.entry?.index ?? `before-${group.children[0]?.index}`">
          <a
            v-if="group.entry"
            :href="`#${group.entry.id}`"
            :class="entryClass(group.entry)"
            :aria-current="group.entry.index === current ? 'location' : undefined"
            @click="onClick($event, group.entry)"
          >
            {{ group.entry.text }}
          </a>
          <ul v-if="group.children.length" class="mt-0.5 ms-3 space-y-0.5 border-s border-default ps-1.5">
            <li v-for="entry in group.children" :key="entry.index">
              <a
                :href="`#${entry.id}`"
                :class="entryClass(entry)"
                :aria-current="entry.index === current ? 'location' : undefined"
                @click="onClick($event, entry)"
              >
                {{ entry.text }}
              </a>
            </li>
          </ul>
        </li>
      </ul>
    </div>
  </nav>
</template>
