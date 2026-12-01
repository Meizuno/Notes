<script setup lang="ts">
// The "Graph" block under a note, beside "Linked from": a small graph of the
// notes it links to and those linking to it (useNoteGraph). Folded until
// opened — the drawing's code loads then — and not there at all for a note
// with no neighbours. A screen reader gets the neighbours as a list of
// links; the picture says nothing the list does not.
import { defineAsyncComponent } from "vue";
import { RouterLink } from "vue-router";

import { useNoteGraph } from "../composables/useNoteGraph";
import { plural, t } from "../lib/i18n";
import type { Backlink, Note } from "../lib/types";

const LocalGraph = defineAsyncComponent(() => import("./LocalGraph.vue"));

const props = defineProps<{ note: Note; backlinks: readonly Backlink[] }>();

const { graph, neighbours, open, toggle } = useNoteGraph(
  () => props.note,
  () => props.backlinks,
);
</script>

<template>
  <section v-if="neighbours" class="kb-note-graph surface px-3 py-3 sm:px-6" aria-labelledby="kb-local-graph">
    <h2 id="kb-local-graph" class="text-sm font-extrabold text-highlighted">
      <button
        type="button"
        class="flex w-full items-center gap-2 rounded-(--radius-chip) px-2 py-1 text-left transition-colors hover:bg-elevated sm:px-3"
        :aria-expanded="open"
        aria-controls="kb-local-graph-body"
        @click="toggle"
      >
        <UIcon name="i-lucide-waypoints" class="size-4 shrink-0 text-primary" />
        {{ t("localGraph.title") }}
        <span class="text-xs font-bold text-dimmed">{{ plural("localGraph.count", neighbours) }}</span>
        <UIcon
          name="i-lucide-chevron-down"
          class="ms-auto size-4 shrink-0 text-muted transition-transform"
          :class="open ? '' : '-rotate-90'"
        />
      </button>
    </h2>
    <div
      v-if="open"
      id="kb-local-graph-body"
      class="relative mt-2 h-64 overflow-hidden rounded-(--radius-box) bg-elevated/40 sm:h-72"
    >
      <LocalGraph :nodes="graph.nodes" :edges="graph.edges" aria-hidden="true" />
      <ul class="sr-only">
        <li v-for="n in graph.nodes.slice(1)" :key="n.id">
          <RouterLink :to="`/${n.slug}`">{{ n.title }}</RouterLink>
        </li>
      </ul>
    </div>
  </section>
</template>
