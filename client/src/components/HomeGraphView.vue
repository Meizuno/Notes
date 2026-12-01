<script setup lang="ts">
import { forceCollide, forceLink, forceManyBody, type Simulation } from "d3-force";
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import { useRouter } from "vue-router";

import type { ForceEdge } from "../composables/useForceGraph";
import { useVault } from "../composables/useVault";
import { api } from "../lib/api";
import { folderColor, topFolderOf } from "../lib/graph-colors";
import { t } from "../lib/i18n";
import type { GraphNode } from "../lib/types";
import ForceGraph, { type NodeLook } from "./ForceGraph.vue";

// Force-directed graph view of the entire vault. Each note node connects to
// its leaf-folder pseudo-node; folder pseudo-nodes connect to their parents,
// so notes cluster around their folder ancestors. The drawing and the hands
// on it (drag, hover, pan, zoom) are ForceGraph's, shared with a note's own
// small graph; what is here is the vault's: its data, its forces, folders
// that read as structure, a colour per top-level folder and its legend.

type Node = GraphNode & { x?: number; y?: number };

const router = useRouter();
const { version } = useVault();

const nodes = shallowRef<Node[]>([]);
const edges = shallowRef<ForceEdge<Node>[]>([]);
// The Nuxt app had the graph in its server-rendered payload; here it arrives
// after mount, and "No notes yet" must not flash while it does.
const loaded = ref(false);

// Static node sizes: a folder reads a bit bigger than a note so the hierarchy
// stays legible, but size no longer scales with degree. Screen size changes
// the *zoom* (via the fit), never the node size.
const FOLDER_RADIUS = 15;
const NOTE_RADIUS = 11;

function topFolder(n: Node): string {
  // Notes carry their parent folder in `folder`; folder pseudo-nodes carry
  // their *parent* path, so to recover the top-level bucket we read the node
  // id (which is `folder:<full path>`).
  if (n.type === "note") return topFolderOf(n.folder);
  return topFolderOf(String(n.id).startsWith("folder:") ? String(n.id).slice("folder:".length) : "");
}

// Folder pseudo-nodes are their folder's hue, as a ring, so they sit
// visually behind their notes.
function look(n: Node): NodeLook {
  const folder = n.type === "folder";
  return {
    radius: folder ? FOLDER_RADIUS : NOTE_RADIUS,
    fill: folderColor(topFolder(n)),
    ring: folder,
    className: folder ? "is-anchor" : undefined,
  };
}

// Truncate long titles so labels don't overlap with neighbours. We cap the
// displayed string (not the font size) at MAX_LABEL chars — the full title
// stays in `n.title`.
const MAX_LABEL = 20;
function label(n: Node): string {
  if (n.title.length <= MAX_LABEL) return n.title;
  return n.title.slice(0, MAX_LABEL - 1).trimEnd() + "…";
}

const centering = (width: number, height: number) => {
  const portrait = width > 0 && width < height;
  return { sx: portrait ? 0.18 : 0.06, sy: 0.06 };
};

const endType = (end: string | Node) => (typeof end === "object" ? end.type : null);

// Shorter, stiffer note→folder edges + longer, looser folder→folder edges.
// This pulls notes tight around their folder anchor while letting folder
// subtrees breathe apart. Folder nodes push harder so their child clusters
// don't overlap.
function forces(simulation: Simulation<Node, ForceEdge<Node>>, links: ForceEdge<Node>[]) {
  const between = (e: ForceEdge<Node>) => endType(e.source) === "folder" && endType(e.target) === "folder";
  simulation
    .force(
      "link",
      forceLink<Node, ForceEdge<Node>>(links)
        .id((d) => d.id)
        .distance((e) => (between(e) ? 140 : 70))
        .strength((e) => (between(e) ? 0.3 : 0.6)),
    )
    .force("charge", forceManyBody<Node>().strength((d) => (d.type === "folder" ? -600 : -300)))
    .force("collide", forceCollide<Node>().radius((d) => look(d).radius + 14));
}

// Only notes navigate; folder pseudo-nodes are structural.
function onSelect(node: Node) {
  if (node.type === "note" && node.slug) void router.push(`/${node.slug}`);
}

// The legend: each top-level folder in its colour, as the nodes wear it.
const legend = computed(() => {
  const seen = new Map<string, string>();
  for (const n of nodes.value) {
    const top = topFolder(n);
    if (top && !seen.has(top)) seen.set(top, folderColor(top));
  }
  return [...seen].map(([name, color]) => ({ name, color })).sort((a, b) => a.name.localeCompare(b.name));
});

async function load() {
  try {
    const graph = await api.getGraph();
    nodes.value = graph.nodes.map((n) => ({ ...n }));
    edges.value = graph.edges.map((e) => ({ ...e }));
  } catch {
    // Keep whatever was drawn; a first failure leaves the empty state.
  } finally {
    loaded.value = true;
  }
}

onMounted(() => void load());

// A note was written elsewhere in the app (useVault().refreshVault()).
watch(version, () => void load());
</script>

<template>
  <ForceGraph
    :nodes="nodes"
    :edges="edges"
    :look="look"
    :label="label"
    :forces="forces"
    :centering="centering"
    @select="onSelect"
  >
    <ul
      v-if="legend.length"
      class="pointer-events-none absolute top-3 left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap gap-1.5"
      :aria-label="t('graph.folders')"
    >
      <li
        v-for="item in legend"
        :key="item.name"
        class="flex items-center gap-1.5 rounded-(--radius-chip) bg-default/80 px-2.5 py-1 text-xs font-bold text-toned shadow-[0_4px_12px_-8px_rgb(30_60_90/0.4)] backdrop-blur dark:bg-elevated/80 dark:shadow-none"
      >
        <span class="size-2 rounded-full" :style="{ background: item.color }" />
        {{ item.name }}
      </li>
    </ul>

    <div v-if="loaded && !nodes.length" class="absolute inset-0 grid place-items-center">
      <div class="flex flex-col items-center gap-3 text-center px-4">
        <UIcon name="i-lucide-network" class="size-10 text-dimmed" />
        <p class="text-sm text-muted">{{ t("tree.empty") }}</p>
        <UButton to="/new" icon="i-lucide-plus" :label="t('tree.createFirst')" size="sm" color="primary" />
      </div>
    </div>
  </ForceGraph>
</template>
