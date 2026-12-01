// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { currentPalette, DEFAULT_PALETTE, initPalette, isPalette, PALETTE_KEY, PALETTES, setPalette } from "../palette";

function themeColors(): string[] {
  return Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')).map((m) => m.content);
}

describe("the palette", () => {
  afterEach(() => {
    setPalette(DEFAULT_PALETTE);
    localStorage.clear();
    document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
  });

  it("has three, calm the default", () => {
    expect(PALETTES).toEqual(["classic", "calm", "quiet"]);
    expect(DEFAULT_PALETTE).toBe("calm");
    expect(isPalette("quiet")).toBe(true);
    expect(isPalette("neon")).toBe(false);
  });

  it("is set on <html>, remembered, and colours the browser bar", () => {
    document.head.insertAdjacentHTML(
      "beforeend",
      '<meta name="theme-color" content="" media="(prefers-color-scheme: light)">' +
        '<meta name="theme-color" content="" media="(prefers-color-scheme: dark)">',
    );
    setPalette("classic");
    expect(currentPalette()).toBe("classic");
    expect(document.documentElement.dataset.palette).toBe("classic");
    expect(localStorage.getItem(PALETTE_KEY)).toBe("classic");
    expect(themeColors()).toEqual(["#8b5cf6", "#8b5cf6"]);

    setPalette("quiet");
    expect(document.documentElement.dataset.palette).toBe("quiet");
    expect(themeColors()).toEqual(["#efece6", "#161514"]);
  });

  it("keeps working when storage is refused", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(() => setPalette("quiet")).not.toThrow();
      expect(document.documentElement.dataset.palette).toBe("quiet");
    } finally {
      Storage.prototype.setItem = original;
    }
  });

  it("paints the palette it started with on boot", () => {
    setPalette("classic");
    delete document.documentElement.dataset.palette;
    initPalette();
    expect(document.documentElement.dataset.palette).toBe("classic");
  });
});
