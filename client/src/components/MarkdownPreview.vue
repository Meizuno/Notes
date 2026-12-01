<script setup lang="ts">
// Markdown rendered whole, without folds — the editor's preview, where the
// Nuxt app used <MDC :value>. Task checkboxes stay disabled, as MDC left them.
//
// Each block is marked with the source line it starts on (data-line), for the
// preview to scroll with the text (useScrollSync), and rendered through a
// cache of its own, into an element of its own: an edit re-renders and
// replaces the block it touched, not the note. The note's footnotes are the
// last block (renderBlocks); a block whose footnote numbers an edit changed
// is drawn again with them.
import { computed, useTemplateRef } from "vue";
import { useRouter } from "vue-router";

import { useChart } from "../composables/useChart";
import { useHighlight } from "../composables/useHighlight";
import { useMath } from "../composables/useMath";
import { useMermaid } from "../composables/useMermaid";
import { newFootnoteScope } from "../lib/footnotes";
import { lexMarkdownLines, renderBlocks, type BlockCache } from "../lib/markdown";
import { footnoteFocus, footnoteTarget, handleProseClick } from "../lib/prose";

const props = defineProps<{ value: string }>();
const router = useRouter();
const root = useTemplateRef<HTMLElement>("root");

const cache: BlockCache = new Map();
const lexed = computed(() => lexMarkdownLines(props.value));
const blocks = computed(() => lexed.value.tokens);
const { highlight } = useHighlight(blocks);
const { chart } = useChart(blocks);
const { mermaid } = useMermaid(blocks);
const { math } = useMath(blocks);
// The preview's footnote ids, apart from the note's own on the same page.
const footnoteScope = newFootnoteScope();
const rendered = computed(() =>
  renderBlocks(
    blocks.value,
    lexed.value.lines,
    { highlight: highlight.value, chart: chart.value, mermaid: mermaid.value, math: math.value, footnoteScope },
    cache,
  ),
);

function onClick(e: MouseEvent) {
  // A footnote's link moves the preview, not the page's address.
  const footnote = footnoteTarget(e, root.value);
  if (footnote) {
    e.preventDefault();
    footnote.scrollIntoView({ block: "center" });
    footnoteFocus(footnote)?.focus({ preventScroll: true });
    return;
  }
  handleProseClick(e, (path) => void router.push(path));
}
</script>

<template>
  <div ref="root" @click="onClick">
    <!-- Each block is rendered through lib/markdown.ts (marked → sanitizer →
         prose); keyed by its source, so an unchanged block keeps its DOM. -->
    <div v-for="b in rendered" :key="b.key" :data-line="b.line" v-html="b.html" />
  </div>
</template>
