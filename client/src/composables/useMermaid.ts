import { shallowRef, watch, type WatchSource } from "vue";
import type { Token } from "marked";

import { hasMermaid, type DrawMermaid } from "../lib/markdown";

/**
 * The diagram renderer, for blocks that hold a ```mermaid fence, once it has
 * loaded. Null until then — a diagram block shows its source meanwhile — and
 * for markdown with no diagram at all, which never fetches it: lib/mermaid.ts
 * and dagre are a chunk of their own.
 */
export function useMermaid(tokens: WatchSource<Token[]>) {
  const mermaid = shallowRef<DrawMermaid | null>(null);
  let loading = false;

  watch(
    tokens,
    (blocks) => {
      if (mermaid.value || loading || !hasMermaid(blocks)) return;
      loading = true;
      import("../lib/mermaid")
        // Text is measured to fit its boxes, so it is measured in the note's
        // own font: wait for it, should it still be on its way.
        .then(async (module) => {
          if (typeof document !== "undefined") await document.fonts?.ready.catch(() => undefined);
          mermaid.value = module.drawMermaid;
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

  return { mermaid };
}
