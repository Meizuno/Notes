<script setup lang="ts">
// A note's neighbours as a small force graph: the note in the middle in the
// primary colour, the notes it links to and those linking to it around it,
// each in its top-level folder's hue as on the home page. A node chosen goes
// to that note. Loaded only when the "Graph" block is opened (NoteGraph), so
// the force layout's code is fetched for a reader who asks for it.
import { forceCollide, forceLink, forceManyBody, type Simulation } from "d3-force";
import { useRouter } from "vue-router";

import type { ForceEdge } from "../composables/useForceGraph";
import { folderColor, topFolderOf } from "../lib/graph-colors";
import type { LocalEdge, LocalNode } from "../lib/local-graph";
import ForceGraph, { type NodeLook } from "./ForceGraph.vue";

type Node = LocalNode & { x?: number; y?: number };

defineProps<{ nodes: LocalNode[]; edges: LocalEdge[] }>();

const router = useRouter();

function look(n: Node): NodeLook {
  if (n.relation === "self") return { radius: 13, fill: "var(--ui-primary)", className: "is-anchor is-current" };
  return { radius: 9, fill: folderColor(topFolderOf(n.folder)) };
}

const MAX_LABEL = 26;
const label = (n: Node) => (n.title.length <= MAX_LABEL ? n.title : `${n.title.slice(0, MAX_LABEL - 1).trimEnd()}…`);

function forces(simulation: Simulation<Node, ForceEdge<Node>>, links: ForceEdge<Node>[]) {
  simulation
    .force("link", forceLink<Node, ForceEdge<Node>>(links).id((d) => d.id).distance(90).strength(0.5))
    .force("charge", forceManyBody<Node>().strength(-260))
    .force("collide", forceCollide<Node>().radius((d) => look(d).radius + 18));
}

const centering = () => ({ sx: 0.1, sy: 0.14 });

function onSelect(node: Node) {
  if (node.relation !== "self") void router.push(`/${node.slug}`);
}
</script>

<template>
  <ForceGraph
    :nodes="nodes"
    :edges="edges"
    :look="look"
    :label="label"
    :forces="forces"
    :centering="centering"
    :label-fade="false"
    :fit-max="1.3"
    :pan-zoom="false"
    :zoom-controls="false"
    @select="onSelect"
  />
</template>
