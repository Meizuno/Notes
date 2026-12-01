<script setup lang="ts">
// Note body, rendered in a single declarative pass — no streaming, no
// MutationObserver. The markdown is parsed once into top-level blocks, nested
// into heading sections (buildSectionTree), and rendered recursively by
// <NoteSection>; folds are plain reactive state.
//
// Fold state lives in the markdown source itself (`<!-- collapsed -->` markers
// — the DB of record). Toggling a fold or a task checkbox rewrites the source
// and persists it; the page remounts this component (keyed on the save
// version) when an edit changes the content, so the prop need not be watched.
//
// The one exception is navigation: jumping to a heading inside a folded
// section ("On this page", useToc), or to a footnote's reference inside one
// (its way back from the list), opens that section for this view only
// (`reveal`). Reading a note does not change it — the marker stays, and the
// section is folded again the next time the note is opened.
//
// A note's footnotes are listed after its last section, outside every fold,
// numbered for the whole note (lib/footnotes.ts) though each section is drawn
// on its own.
import type { Token } from "marked";
import { computed, nextTick, onMounted, provide, ref } from "vue";
import { useRouter } from "vue-router";

import { useChart } from "../composables/useChart";
import { useHighlight } from "../composables/useHighlight";
import { useMath } from "../composables/useMath";
import { useMermaid } from "../composables/useMermaid";
import { useStickyTables } from "../composables/useStickyTables";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { newFootnoteScope } from "../lib/footnotes";
import { lexMarkdown, renderFootnotes, renderTokens, setTaskChecked, type RenderOptions } from "../lib/markdown";
import { buildSectionTree, repeatsTitle } from "../lib/markdown-sections";
import { getCollapsedIndices, toggleHeadingCollapsed, toggleNthTask } from "../lib/markdown-source";
import { foldsAround, foldsSettled, NOTE_FOLD_KEY, type NoteFoldApi } from "../lib/note-fold";
import { footnoteFocus, footnoteTarget, handleProseClick } from "../lib/prose";
import { noteOutline, type TocEntry } from "../lib/toc";
import NoteSection from "./NoteSection.vue";

// `updatedAt` mirrors the Nuxt prop: the page keys this component on it, so an
// edit remounts it and the parse below runs again.
const props = defineProps<{ id: string; content: string; updatedAt: string; title?: string }>();
const emit = defineEmits<{
  /** The headings drawn, for "On this page" — said once the body is on the page. */
  outline: [entries: TocEntry[]];
}>();
const router = useRouter();

const source = ref(props.content);
const proseRef = ref<HTMLElement | null>(null);
useStickyTables(proseRef);

// Parse once. The blocks are not reactive state: they never change for the
// life of this component, and the renderer looks headings up by identity.
const blocks = lexMarkdown(props.content);
const tree = buildSectionTree<Token>(blocks);
const isEmpty = !tree.lead.length && !tree.sections.length;

const { highlight } = useHighlight(() => blocks);
const { chart } = useChart(() => blocks);
const { mermaid } = useMermaid(() => blocks);
const { math } = useMath(() => blocks);

// This view's footnote ids, apart from an editor's preview on the same page.
const footnoteScope = newFootnoteScope();
const drawWith = (): RenderOptions => ({
  highlight: highlight.value,
  chart: chart.value,
  mermaid: mermaid.value,
  math: math.value,
  footnoteScope,
});

// Task checkboxes are interactive here (the Nuxt app's enableCheckboxes).
const render = (slice: Token[]) => renderTokens(slice, { ...drawWith(), interactiveTasks: true });
const leadHtml = computed(() => render(tree.lead));
const footnotesHtml = computed(() => renderFootnotes(blocks, drawWith()));

const collapsedIndices = computed(() => getCollapsedIndices(source.value));

// Folded sections shown open for this view only: opened by `reveal`, never
// written back. A reactive Set, so isCollapsed below tracks it.
const opened = ref(new Set<number>());
const isCollapsed = (index: number) => collapsedIndices.value.has(index) && !opened.value.has(index);

// A note that opens with `# <its title>` (most do) would say its title twice
// under the page's own. That first heading is dropped from view — unless it
// is folded, when hiding it would leave its section with no way to open.
const leadIsBlank = tree.lead.every((block) => block.type === "space" || block.type === "footnoteDef");
const titleSection = computed(() => {
  const first = tree.sections[0];
  if (!props.title || !first || !leadIsBlank) return null;
  if (!repeatsTitle(first.heading, props.title) || collapsedIndices.value.has(first.index)) return null;
  return first.index;
});

// Single in-flight PUT so rapid toggles don't race; a failed save doesn't
// poison later ones (we swallow on the chain).
let savePending: Promise<void> | null = null;
function persist() {
  const snapshot = source.value;
  const prev = savePending ?? Promise.resolve();
  savePending = prev
    .catch(() => {})
    .then(() => api.updateNote(props.id, { content: snapshot }).then(() => undefined));
}

function toggle(index: number) {
  // Open only because somebody jumped into it: folding it again is going
  // back to what the note already says, so there is nothing to write.
  if (opened.value.has(index)) {
    opened.value.delete(index);
    if (collapsedIndices.value.has(index)) return;
  }
  const next = toggleHeadingCollapsed(source.value, index);
  if (next === source.value) return;
  source.value = next;
  persist();
}

provide<NoteFoldApi>(NOTE_FOLD_KEY, {
  isCollapsed,
  toggle,
  render,
});

/**
 * Show the given sections open — the ones around a heading somebody is
 * jumping to — without touching the note. True when any of them was folded,
 * so the caller knows to let the unfolding finish before it scrolls.
 */
function reveal(sections: readonly number[]): boolean {
  let changed = false;
  for (const index of sections) {
    if (!isCollapsed(index)) continue;
    opened.value.add(index);
    changed = true;
  }
  return changed;
}
defineExpose({ reveal });

onMounted(() => emit("outline", noteOutline(tree, props.title)));

async function onCheckboxChange(e: Event) {
  const input = e.target;
  if (!(input instanceof HTMLInputElement) || input.type !== "checkbox" || !proseRef.value) return;
  // Index among checkboxes in document order maps 1:1 onto the Nth task line.
  // A footnote's are drawn last, in the list, and disabled; they come after
  // every other and are never ticked.
  const boxes = Array.from(proseRef.value.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
  const n = boxes.indexOf(input);
  if (n < 0) return;
  const newChecked = input.checked;
  try {
    const next = toggleNthTask(source.value, n, newChecked);
    if (next === null) return;
    source.value = next;
    setTaskChecked(blocks, n, newChecked);
    persist();
    await savePending;
  } catch {
    input.checked = !newChecked; // roll back the visual toggle on save failure
    setTaskChecked(blocks, n, !newChecked);
  }
}

function onClick(e: MouseEvent) {
  const footnote = footnoteTarget(e, proseRef.value);
  if (footnote) {
    e.preventDefault();
    void jumpTo(footnote);
    return;
  }
  handleProseClick(e, (path) => void router.push(path));
}

/**
 * Take the reader to a footnote's entry, or back to its reference — opening
 * the sections a reference is folded away in first, for this view only, as a
 * jump from "On this page" does — and leave the focus there.
 */
async function jumpTo(target: HTMLElement) {
  if (!proseRef.value) return;
  if (reveal(foldsAround(target, proseRef.value))) {
    await nextTick();
    await foldsSettled(proseRef.value);
  }
  const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  footnoteFocus(target)?.focus({ preventScroll: true });
}
</script>

<template>
  <div
    ref="proseRef"
    class="prose max-w-none text-[1.02rem] text-default"
    @change="onCheckboxChange"
    @click="onClick"
  >
    <div v-if="tree.lead.length" v-html="leadHtml" />
    <NoteSection v-for="s in tree.sections" :key="s.index" :section="s" :headless="s.index === titleSection" />
    <div v-if="footnotesHtml" v-html="footnotesHtml" />
    <p v-if="isEmpty" class="text-muted italic text-sm">{{ t("note.empty") }}</p>
  </div>
</template>
