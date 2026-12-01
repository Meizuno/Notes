import {
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";

// A force-directed graph's behaviour, whatever it shows: the vault on the
// home page (HomeGraphView), a note's neighbours under it (LocalGraph).
// ForceGraph.vue draws the SVG; this runs the simulation and the hands on
// it. Dragging a node pins it under the pointer and the rest responds; a
// node pressed and let go without moving is chosen (`onSelect`). Hovering
// lights a node and its neighbours and dims the rest. Wheel zooms around the
// pointer, dragging empty space pans, two fingers pinch — where the graph
// has the page's room to itself (`panZoom`).
//
// Rendering strategy: Vue creates the SVG elements once per load of the
// graph, and nothing after that goes through it. Each simulation tick writes
// the positions straight onto those elements; pan and zoom are one attribute
// on the layer group and two CSS variables; a hover sets classes on the
// hovered node's neighbourhood and lets CSS dim the rest. Re-rendering the
// whole SVG through Vue on every tick and every hover froze the page from a
// few hundred notes up.

export type ForceNode = SimulationNodeDatum & { id: string };

export type ForceEdge<N extends ForceNode> = SimulationLinkDatum<N> & {
  source: string | N;
  target: string | N;
};

export interface ForceGraphOptions<N extends ForceNode> {
  /** The forces besides the pull to the middle — links, charge, collision —
   *  set on each new simulation. */
  forces: (simulation: Simulation<N, ForceEdge<N>>, edges: ForceEdge<N>[]) => void;
  /** How hard the graph is pulled to the middle along each axis, for a view
   *  of this size. */
  centering?: (width: number, height: number) => { sx: number; sy: number };
  /** A node pressed and let go without dragging it. */
  onSelect?: (node: N) => void;
  /** Labels fade in with the zoom — a large graph — rather than always show. */
  labelFade?: boolean;
  /** The closest a fit to the view may zoom in. */
  fitMax?: number;
  /** The view's own wheel, pan and pinch. Off inside a page that scrolls:
   *  the page keeps the wheel and the swipe, and the graph keeps its fit. */
  panZoom?: boolean;
}

const PREWARM_TICKS = 80;
// Past this many nodes the settling is not animated. A tick of the forces and
// a repaint of thousands of SVG elements cost more than a frame, so drawing
// every tick froze the page for the length of the settling. Instead the
// layout runs to rest in slices between frames — the page stays responsive —
// and is drawn once.
const ANIMATED_MAX_NODES = 300;
// How long one slice of layout may hold the main thread.
const SLICE_MS = 12;
const FIT_PADDING = 50;

// Label opacity is driven purely by the zoom level — the same for every label.
// Zoomed out, labels fade to 0 (so a dense graph, or any graph on a small
// screen where the fit zoom is lower, isn't a wall of overlapping text); they
// fade up to full as you zoom in. Driven via the `--label-opacity` custom
// property so the hover-fade rule (.node-faded .label) still wins.
const LABEL_ZOOM_MIN = 0.8; // at/below this k, labels are hidden
const LABEL_ZOOM_MAX = 1.7; // at/above this k, labels are fully shown
const LABEL_MID_BUMP = 1.0; // lifts the mid-zoom opacity (0 at both ends, +BUMP/4 at the centre)

const endId = <N extends ForceNode>(end: string | N) => (typeof end === "object" ? end.id : String(end));

export function useForceGraph<N extends ForceNode>(options: ForceGraphOptions<N>) {
  const { labelFade = true, fitMax = 1.5, panZoom = true } = options;
  const centering = options.centering ?? (() => ({ sx: 0.06, sy: 0.06 }));

  const nodes = shallowRef<N[]>([]);
  const edges = shallowRef<ForceEdge<N>[]>([]);
  const containerRef = ref<HTMLElement | null>(null);
  const viewRef = ref<SVGGElement | null>(null);
  const width = ref(0);
  const height = ref(0);
  // Pan and zoom. Not reactive: applyView() writes it to the layer group.
  const transform = { x: 0, y: 0, k: 1 };
  const userInteracted = ref(false);

  // The SVG elements, by position in `nodes` / `edges`, set by the template's
  // function refs. Written to directly on every tick.
  let nodeEls: (SVGGElement | null)[] = [];
  let edgeEls: (SVGLineElement | null)[] = [];
  const nodeElById = new Map<string, SVGGElement>();
  function setNodeEl(i: number, el: unknown) {
    const g = (el as SVGGElement | null) ?? null;
    nodeEls[i] = g;
    const node = nodes.value[i];
    if (g && node) nodeElById.set(node.id, g);
  }
  function setEdgeEl(i: number, el: unknown) {
    edgeEls[i] = (el as SVGLineElement | null) ?? null;
  }

  // Who is next to whom, built once per load: a hover lights the node, its
  // neighbours and the edges between them, and CSS dims everything else.
  let neighbourIds = new Map<string, string[]>();
  let incidentEdges = new Map<string, number[]>();
  function indexNeighbours() {
    neighbourIds = new Map();
    incidentEdges = new Map();
    edges.value.forEach((e, i) => {
      const s = endId(e.source);
      const t = endId(e.target);
      for (const [a, b] of [
        [s, t],
        [t, s],
      ] as const) {
        const list = neighbourIds.get(a);
        if (list) list.push(b);
        else neighbourIds.set(a, [b]);
        const incident = incidentEdges.get(a);
        if (incident) incident.push(i);
        else incidentEdges.set(a, [i]);
      }
    });
  }

  let hovered: string | null = null;
  let lit: Element[] = [];
  function hover(id: string | null) {
    if (hovered === id) return;
    for (const el of lit) el.classList.remove("is-lit");
    lit = [];
    hovered = id;
    const root = containerRef.value;
    if (!root) return;
    root.classList.toggle("is-focused", id !== null);
    if (id === null) return;
    for (const nid of [id, ...(neighbourIds.get(id) ?? [])]) {
      const el = nodeElById.get(nid);
      if (el) lit.push(el);
    }
    for (const i of incidentEdges.get(id) ?? []) {
      const el = edgeEls[i];
      if (el) lit.push(el);
    }
    for (const el of lit) el.classList.add("is-lit");
  }

  /** Positions from the simulation onto the elements. */
  function draw() {
    const ns = nodes.value;
    for (let i = 0; i < ns.length; i++) {
      const el = nodeEls[i];
      const n = ns[i]!;
      if (el) el.setAttribute("transform", `translate(${(n.x ?? 0).toFixed(1)},${(n.y ?? 0).toFixed(1)})`);
    }
    const es = edges.value;
    for (let i = 0; i < es.length; i++) {
      const el = edgeEls[i];
      if (!el) continue;
      const s = es[i]!.source as N;
      const t = es[i]!.target as N;
      el.setAttribute("x1", (s.x ?? 0).toFixed(1));
      el.setAttribute("y1", (s.y ?? 0).toFixed(1));
      el.setAttribute("x2", (t.x ?? 0).toFixed(1));
      el.setAttribute("y2", (t.y ?? 0).toFixed(1));
    }
  }

  function labelOpacity(): number {
    if (!labelFade) return 1;
    const z = Math.min(1, Math.max(0, (transform.k - LABEL_ZOOM_MIN) / (LABEL_ZOOM_MAX - LABEL_ZOOM_MIN)));
    // Concave bump: same 0 and 1 endpoints, but the middle of the zoom range gets
    // a little extra opacity so labels read sooner through the fade-in.
    return z + LABEL_MID_BUMP * z * (1 - z);
  }

  /** Pan and zoom onto the layer group; the zoom also sizes and fades labels. */
  function applyView() {
    viewRef.value?.setAttribute("transform", `translate(${transform.x},${transform.y}) scale(${transform.k})`);
    const root = containerRef.value;
    if (!root) return;
    root.style.setProperty("--k", String(transform.k));
    const fade = labelOpacity();
    root.style.setProperty("--label-opacity", fade.toFixed(3));
    // Invisible labels are not drawn at all: a text with a halo is the most
    // expensive thing on the canvas, and there is one per note.
    root.classList.toggle("labels-off", fade < 0.02);
  }

  let simulation: Simulation<N, ForceEdge<N>> | null = null;
  let layoutRun = 0;

  function startSim() {
    if (simulation) simulation.stop();
    simulation = null;
    if (!nodes.value.length) return;
    // Bail while the container is hidden / zero-size. measure() starts the sim
    // once the container has a real size, so a hidden graph never wastes a
    // simulation.
    if (width.value === 0 || height.value === 0) return;

    const { sx, sy } = centering(width.value, height.value);
    const sim = forceSimulation<N, ForceEdge<N>>(nodes.value);
    options.forces(sim, edges.value);
    sim
      .force("x", forceX<N>(width.value / 2).strength(sx))
      .force("y", forceY<N>(height.value / 2).strength(sy))
      .alphaDecay(0.05);
    simulation = sim;

    sim.stop();
    sim.tick(PREWARM_TICKS);

    if (nodes.value.length <= ANIMATED_MAX_NODES) {
      onTick();
      sim.alpha(0.3).on("tick", onTick).restart();
      return;
    }
    // Large: settle without drawing, a slice at a time, then draw once. Drags
    // later restart the simulation with the tick handler on.
    const run = ++layoutRun;
    sim.alpha(0.3);
    const slice = () => {
      if (run !== layoutRun || sim !== simulation) return;
      const until = performance.now() + SLICE_MS;
      while (sim.alpha() > sim.alphaMin() && performance.now() < until) sim.tick();
      if (sim.alpha() > sim.alphaMin()) {
        setTimeout(slice, 0);
        return;
      }
      onTick();
      sim.on("tick", onTick);
    };
    onTick();
    setTimeout(slice, 0);
  }

  function onTick() {
    draw();
    if (!userInteracted.value) fitToViewport();
  }

  function fitToViewport() {
    if (!nodes.value.length || width.value === 0 || height.value === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes.value) {
      if (n.x == null || n.y == null) continue;
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    if (!isFinite(minX) || !isFinite(minY)) return;

    const bboxW = Math.max(1, maxX - minX);
    const bboxH = Math.max(1, maxY - minY);
    const k = Math.min((width.value - 2 * FIT_PADDING) / bboxW, (height.value - 2 * FIT_PADDING) / bboxH, fitMax);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    transform.k = k;
    transform.x = width.value / 2 - cx * k;
    transform.y = height.value / 2 - cy * k;
    applyView();
  }

  /** Zoom around a point of the view (its middle by default). */
  function zoomAround(factor: number, mx = width.value / 2, my = height.value / 2) {
    const newK = Math.min(8, Math.max(0.2, transform.k * factor));
    transform.x = mx - (mx - transform.x) * (newK / transform.k);
    transform.y = my - (my - transform.y) * (newK / transform.k);
    transform.k = newK;
    applyView();
  }

  // The zoom buttons: around the middle of the view, or back to everything.
  function zoomBy(factor: number) {
    userInteracted.value = true;
    zoomAround(factor);
  }

  function refit() {
    userInteracted.value = false;
    fitToViewport();
  }

  function onWheel(e: WheelEvent) {
    if (!panZoom) return;
    e.preventDefault();
    userInteracted.value = true;
    const rect = containerRef.value!.getBoundingClientRect();
    zoomAround(Math.exp(-e.deltaY * 0.001), e.clientX - rect.left, e.clientY - rect.top);
  }

  // Pointer state for pan + pinch. We track every pointer that lands on empty
  // graph space (node pointers go through their own handlers and are excluded
  // here). One active pointer → pan; two → pinch.
  const activePointers = new Map<number, { x: number; y: number }>();
  let panStart = { x: 0, y: 0, tx: 0, ty: 0 };
  let lastPinchDistance = 0;

  function setPanAnchor(x: number, y: number) {
    panStart = { x, y, tx: transform.x, ty: transform.y };
  }

  function onPanStart(e: PointerEvent) {
    if (!panZoom || (e.target as Element).closest("[data-node]")) return;
    userInteracted.value = true;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      setPanAnchor(e.clientX, e.clientY);
    } else if (activePointers.size === 2) {
      // Two-finger gesture begins; seed the pinch baseline distance.
      const [p1, p2] = [...activePointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      lastPinchDistance = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    }
  }

  function onPanMove(e: PointerEvent) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      // One finger / mouse → pan.
      transform.x = panStart.tx + (e.clientX - panStart.x);
      transform.y = panStart.ty + (e.clientY - panStart.y);
      applyView();
    } else if (activePointers.size === 2) {
      // Two fingers → pinch-zoom anchored at the midpoint, same around-cursor
      // math the wheel handler uses.
      const [p1, p2] = [...activePointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (lastPinchDistance > 0 && dist > 0) {
        const rect = containerRef.value!.getBoundingClientRect();
        zoomAround(dist / lastPinchDistance, (p1.x + p2.x) / 2 - rect.left, (p1.y + p2.y) / 2 - rect.top);
      }
      lastPinchDistance = dist;
    }
  }

  function onPanEnd(e: PointerEvent) {
    if (!activePointers.has(e.pointerId)) return;
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    activePointers.delete(e.pointerId);

    if (activePointers.size === 1) {
      // Lifted one finger of a pinch — reset pan anchor so the remaining finger
      // continues from where it currently is, not from where it started the
      // pinch.
      const p = [...activePointers.values()][0]!;
      setPanAnchor(p.x, p.y);
      lastPinchDistance = 0;
    } else if (activePointers.size === 0) {
      lastPinchDistance = 0;
    }
  }

  let dragState: { id: string; moved: boolean } | null = null;

  function toGraphCoords(e: PointerEvent) {
    const rect = containerRef.value!.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - transform.x) / transform.k,
      y: (e.clientY - rect.top - transform.y) / transform.k,
    };
  }

  function onNodePointerDown(node: N, e: PointerEvent) {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (simulation) simulation.alphaTarget(0.3).restart();
    const { x, y } = toGraphCoords(e);
    node.fx = x;
    node.fy = y;
    dragState = { id: node.id, moved: false };
  }

  function onNodePointerMove(node: N, e: PointerEvent) {
    if (!dragState || dragState.id !== node.id) return;
    dragState.moved = true;
    userInteracted.value = true;
    const { x, y } = toGraphCoords(e);
    node.fx = x;
    node.fy = y;
  }

  function onNodePointerUp(node: N, e: PointerEvent) {
    if (!dragState || dragState.id !== node.id) return;
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    if (simulation) simulation.alphaTarget(0);
    node.fx = null;
    node.fy = null;
    if (!dragState.moved && e.type === "pointerup") options.onSelect?.(node);
    dragState = null;
  }

  function measure() {
    if (!containerRef.value) return;
    const rect = containerRef.value.getBoundingClientRect();
    width.value = rect.width;
    height.value = rect.height;
    if (simulation) {
      const { sx, sy } = centering(width.value, height.value);
      simulation
        .force("x", forceX<N>(width.value / 2).strength(sx))
        .force("y", forceY<N>(height.value / 2).strength(sy))
        .alpha(0.3)
        .restart();
    } else if (width.value > 0 && height.value > 0 && nodes.value.length) {
      // First time we have a real size (initial paint, or the viewport just
      // grew and un-hid the graph) — kick the simulation off now.
      startSim();
    }
  }

  /** Show a new graph: drawn once Vue has made its elements. */
  async function setGraph(nextNodes: N[], nextEdges: ForceEdge<N>[]) {
    hover(null);
    nodeEls = [];
    edgeEls = [];
    nodeElById.clear();
    nodes.value = nextNodes;
    edges.value = nextEdges;
    indexNeighbours();
    await nextTick();
    applyView();
    startSim();
  }

  onMounted(() => {
    // measure() starts the sim once the container has a real size and the
    // graph has arrived, so a graph that's CSS-hidden does no work until shown.
    measure();
    window.addEventListener("resize", measure);
    applyView();
  });

  onBeforeUnmount(() => {
    window.removeEventListener("resize", measure);
    layoutRun++;
    simulation?.stop();
  });

  return {
    nodes,
    edges,
    containerRef,
    viewRef,
    width,
    height,
    setNodeEl,
    setEdgeEl,
    setGraph,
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
  };
}
