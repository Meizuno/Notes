import { shallowRef, watch, type WatchSource } from "vue";
import type { Token } from "marked";

import { hasChart, type DrawChart } from "../lib/markdown";

/**
 * The chart renderer, for blocks that hold a ```chart fence, once it has
 * loaded. Null until then — a chart block shows its source meanwhile — and
 * for markdown with no chart at all, which never fetches it: lib/chart.ts and
 * d3 are a chunk of their own.
 */
export function useChart(tokens: WatchSource<Token[]>) {
  const chart = shallowRef<DrawChart | null>(null);
  let loading = false;

  watch(
    tokens,
    (blocks) => {
      if (chart.value || loading || !hasChart(blocks)) return;
      loading = true;
      import("../lib/chart")
        .then((module) => {
          chart.value = module.drawChart;
        })
        .catch(() => {
          /* offline or a stale build: the source stays as code, and the next edit asks again */
        })
        .finally(() => {
          loading = false;
        });
    },
    { immediate: true },
  );

  return { chart };
}
