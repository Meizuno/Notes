// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { nextTick, ref } from "vue";
import { vi } from "vitest";

import { useMath } from "../../composables/useMath";
import { lexMarkdown } from "../markdown";

describe("the formula renderer", () => {
  it("is loaded only once a note has math, then draws it", async () => {
    // Money, code and a chart are not math.
    const blocks = ref(lexMarkdown("It costs $5 and $10.\n\n`$x$`\n\n```chart\ntype: bar\n```"));
    const { math } = useMath(blocks);
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(math.value).toBeNull();

    blocks.value = lexMarkdown("- In a list: $e^{i\\pi} + 1 = 0$");
    await vi.waitFor(() => expect(math.value).not.toBeNull());
    const drawn = math.value!("x^2", false);
    expect("html" in drawn && drawn.html.startsWith("<math")).toBe(true);
  });
});
