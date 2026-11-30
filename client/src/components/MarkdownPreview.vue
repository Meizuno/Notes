<script setup lang="ts">
// Markdown rendered whole, without folds — the editor's preview, where the
// Nuxt app used <MDC :value>. Task checkboxes stay disabled, as MDC left them.
//
// Each block is marked with the source line it starts on (data-line), for the
// preview to scroll with the text (useScrollSync), and rendered through a
// cache of its own, into an element of its own: an edit re-renders and
// replaces the block it touched, not the note.
import { computed } from "vue";
import { useRouter } from "vue-router";

import { useChart } from "../composables/useChart";
import { useHighlight } from "../composables/useHighlight";
import { useMermaid } from "../composables/useMermaid";
import { lexMarkdownLines, renderBlocks, type BlockCache } from "../lib/markdown";
import { handleProseClick } from "../lib/prose";

const props = defineProps<{ value: string }>();
const router = useRouter();

const cache: BlockCache = new Map();
const lexed = computed(() => lexMarkdownLines(props.value));
const blocks = computed(() => lexed.value.tokens);
const { highlight } = useHighlight(blocks);
const { chart } = useChart(blocks);
const { mermaid } = useMermaid(blocks);
const rendered = computed(() =>
  renderBlocks(
    blocks.value,
    lexed.value.lines,
    { highlight: highlight.value, chart: chart.value, mermaid: mermaid.value },
    cache,
  ),
);

function onClick(e: MouseEvent) {
  handleProseClick(e, (path) => void router.push(path));
}
</script>

<template>
  <div @click="onClick">
    <!-- Each block is rendered through lib/markdown.ts (marked → sanitizer →
         prose); keyed by its source, so an unchanged block keeps its DOM. -->
    <div v-for="b in rendered" :key="b.key" :data-line="b.line" v-html="b.html" />
  </div>
</template>
