// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

import { useMermaid } from "../../composables/useMermaid";
import { lexMarkdown } from "../markdown";

describe("the diagram renderer", () => {
  it("is loaded only once a note has a mermaid block, then draws it", async () => {
    const blocks = ref(lexMarkdown("# Plain\n\n```ts\nconst a = 1;\n```\n\n```chart\ntype: bar\n```"));
    const { mermaid } = useMermaid(blocks);
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mermaid.value).toBeNull();

    blocks.value = lexMarkdown("Text.\n\n> ```mermaid\n> flowchart TD\n>   A --> B\n> ```");
    await vi.waitFor(() => expect(mermaid.value).not.toBeNull());
    expect(mermaid.value!("flowchart TD\n  A --> B")).toContain('role="img"');
  });
});
