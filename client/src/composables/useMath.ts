import { shallowRef, watch, type WatchSource } from "vue";
import type { Token } from "marked";

import { hasMath, type DrawMath } from "../lib/markdown";

/**
 * The formula renderer, for blocks that hold math — `$…$`, `$$…$$` or a
 * ```math fence — once it has loaded. Null until then — a formula shows its
 * source meanwhile — and for markdown with no math at all, which never
 * fetches it: lib/math.ts and KaTeX are a chunk of their own.
 */
export function useMath(tokens: WatchSource<Token[]>) {
  const math = shallowRef<DrawMath | null>(null);
  let loading = false;

  watch(
    tokens,
    (blocks) => {
      if (math.value || loading || !hasMath(blocks)) return;
      loading = true;
      import("../lib/math")
        .then((module) => {
          math.value = module.drawMath;
        })
        .catch(() => {
          /* offline or a stale build: the source stays as written, and the next edit asks again */
        })
        .finally(() => {
          loading = false;
        });
    },
    { immediate: true },
  );

  return { math };
}
