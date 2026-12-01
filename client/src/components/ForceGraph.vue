<script setup lang="ts" generic="N extends ForceNode">
// A force-directed graph, drawn: the SVG of its nodes and edges, the zoom
// buttons, and the look both graphs share — the home page's vault
// (HomeGraphView) and a note's neighbours (LocalGraph). What each node looks
// like and says is the caller's; the simulation and the hands on it are
// useForceGraph's. A node chosen (pressed, not dragged) is emitted.
import type { Simulation } from "d3-force";
import { computed, watch } from "vue";

import { useForceGraph, type ForceEdge, type ForceNode } from "../composables/useForceGraph";
import { t } from "../lib/i18n";

/** How a node is drawn. A ring is a lighter disc with an outline: a node
 *  that is structure (a folder) rather than a place to go. */
export interface NodeLook {
  radius: number;
  fill: string;
  ring?: boolean;
  /** `is-anchor`: its label always shows, bolder; `is-current`: the note
   *  the graph is about. */
  className?: string;
}

const props = withDefaults(
  defineProps<{
    nodes: N[];
    edges: ForceEdge<N>[];
    look: (node: N) => NodeLook;
    label: (node: N) => string;
    forces: (simulation: Simulation<N, ForceEdge<N>>, edges: ForceEdge<N>[]) => void;
    centering?: (width: number, height: number) => { sx: number; sy: number };
    labelFade?: boolean;
    fitMax?: number;
    panZoom?: boolean;
    zoomControls?: boolean;
  }>(),
  { centering: undefined, labelFade: true, fitMax: 1.5, panZoom: true, zoomControls: true },
);

const emit = defineEmits<{ select: [node: N] }>();

const graph = useForceGraph<N>({
  forces: (simulation, edges) => props.forces(simulation, edges),
  centering: props.centering,
  labelFade: props.labelFade,
  fitMax: props.fitMax,
  panZoom: props.panZoom,
  onSelect: (node) => emit("select", node),
});
const {
  nodes,
  edges,
  containerRef,
  viewRef,
  width,
  height,
  setNodeEl,
  setEdgeEl,
  hover,
  zoomBy,
  refit,
  onWheel,
  onPanStart,
  onPanMove,
  onPanEnd,
  onNodePointerDown,
  onNodePointerMove,
  onNodePointerUp,
} = graph;

// The simulation moves what it is given: it gets copies, never the caller's.
watch(
  () => [props.nodes, props.edges] as const,
  ([ns, es]) =>
    void graph.setGraph(
      ns.map((n) => ({ ...n })),
      es.map((e) => ({ ...e })),
    ),
  { immediate: true },
);

const looks = computed(() => nodes.value.map((n) => props.look(n)));
</script>

<template>
  <div
    ref="containerRef"
    class="graph-root"
    :class="{ 'is-static': !panZoom }"
    @wheel="onWheel"
    @pointerdown="onPanStart"
    @pointermove="onPanMove"
    @pointerup="onPanEnd"
    @pointercancel="onPanEnd"
  >
    <svg :width="width" :height="height" class="block">
      <!-- Pan / zoom layer: its transform is written by applyView(). -->
      <g ref="viewRef">
        <line v-for="(e, i) in edges" :key="`e${i}`" :ref="(el) => setEdgeEl(i, el)" class="edge" />
        <g
          v-for="(n, i) in nodes"
          :key="n.id"
          :ref="(el) => setNodeEl(i, el)"
          data-node
          class="node-g"
          :class="looks[i]?.className"
          @pointerenter="hover(n.id)"
          @pointerleave="hover(null)"
          @pointerdown="onNodePointerDown(n, $event)"
          @pointermove="onNodePointerMove(n, $event)"
          @pointerup="onNodePointerUp(n, $event)"
          @pointercancel="onNodePointerUp(n, $event)"
        >
          <!-- Transparent hit target larger than the visible disc, so taps on
               phones don't need pixel-perfect aim. -->
          <circle :r="Math.max(looks[i]?.radius ?? 0, 14)" fill="transparent" class="node-hit" />
          <circle
            :r="looks[i]?.radius"
            :style="{ fill: looks[i]?.fill, stroke: looks[i]?.ring ? looks[i]?.fill : 'transparent' }"
            :fill-opacity="looks[i]?.ring ? 0.6 : 1"
            :stroke-width="looks[i]?.ring ? 2 : 0"
            class="node"
            pointer-events="none"
          />
          <text :y="(looks[i]?.radius ?? 0) + 12" text-anchor="middle" class="label">{{ label(n) }}</text>
        </g>
      </g>
    </svg>

    <div
      v-if="zoomControls && nodes.length"
      class="absolute right-3 bottom-3 flex flex-col gap-0.5 rounded-(--radius-control) bg-default/85 p-1 shadow-[0_6px_18px_-10px_rgb(30_60_90/0.45)] backdrop-blur dark:bg-elevated/85 dark:shadow-none dark:ring-1 dark:ring-white/6"
      @pointerdown.stop
      @wheel.stop
    >
      <UButton icon="i-lucide-plus" variant="ghost" color="neutral" size="sm" :aria-label="t('graph.zoomIn')" @click="zoomBy(1.3)" />
      <UButton icon="i-lucide-minus" variant="ghost" color="neutral" size="sm" :aria-label="t('graph.zoomOut')" @click="zoomBy(1 / 1.3)" />
      <UButton icon="i-lucide-maximize" variant="ghost" color="neutral" size="sm" :aria-label="t('graph.fit')" @click="refit" />
    </div>

    <slot />
  </div>
</template>

<style scoped>
.graph-root {
  position: relative;
  width: 100%;
  height: 100%;
  background-color: transparent;
  cursor: grab;
  overflow: hidden;
  user-select: none;
  touch-action: none;
}
.graph-root:active {
  cursor: grabbing;
}
/* Inside a page that scrolls: the page keeps the swipe; a node is still
   dragged and tapped. */
.graph-root.is-static {
  cursor: default;
  touch-action: auto;
}
.graph-root.is-static .node-g {
  touch-action: none;
}

.edge {
  stroke: var(--ui-border-accented);
  stroke-width: 1;
  pointer-events: none;
  transition: stroke-opacity 200ms ease-out;
}
/* Light mode: the border tokens are too faint on white, so use the muted
   text token for the connection lines — a proper grey that reads clearly.
   Dark mode keeps the accented border stroke. */
html:not(.dark) .edge {
  stroke: var(--ui-color-neutral-400);
}
.node-g {
  transition: opacity 200ms ease-out;
}

.node {
  cursor: pointer;
}
.is-anchor .node {
  cursor: grab;
}

/* Labels: sized against the zoom so they stay readable (--k), faded in with
   it (--label-opacity, set by applyView). An anchor's label — a folder, the
   note a graph is about — is a landmark and always shows. */
.label {
  fill: var(--ui-text-toned);
  font-weight: 600;
  font-size: max(10px, calc(12px / var(--k, 1)));
  pointer-events: none;
  paint-order: stroke;
  stroke: var(--ui-bg);
  stroke-width: 3;
  stroke-linejoin: round;
  opacity: var(--label-opacity, 1);
  transition: opacity 200ms ease-out;
}
.labels-off .node-g:not(.is-anchor):not(.is-lit) .label {
  display: none;
}
.is-anchor .label {
  font-weight: 800;
  fill: var(--ui-text-highlighted);
  opacity: 1;
}
.is-current .node {
  cursor: default;
}

/* A hover: the node and its neighbours lit, their labels shown, the rest
   dimmed — classes set by hover(), so nothing re-renders. */
.is-focused .node-g:not(.is-lit) {
  opacity: 0.18;
}
.is-focused .node-g.is-lit .label {
  opacity: 1;
}
.is-focused .edge:not(.is-lit) {
  stroke-opacity: 0.2;
}
</style>
