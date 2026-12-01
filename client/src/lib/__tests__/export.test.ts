// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { frontMatter, markdownFileName, noteMarkdown, type ExportedNote } from "../export";

// One note as a Markdown file: the same front matter, byte for byte, as the
// server writes into its zip (server/tests/vault/test_export.py has these
// cases from its side).

const NOTE: ExportedNote = {
  slug: "event-sourcing",
  title: "Event Sourcing",
  description: null,
  folder: "Programming/Patterns",
  tags: ["ddd", "c++"],
  status: "draft",
  language: "en",
  original_language: "en",
  created_at: "2026-01-02T03:04:05.678Z",
  updated_at: "2026-02-03T04:05:06.000Z",
  content: "## Why\n\nBecause.",
};

describe("the front matter", () => {
  it("says what the note is, as the server says it", () => {
    expect(frontMatter(NOTE)).toBe(
      [
        "---",
        'title: "Event Sourcing"',
        'folder: "Programming/Patterns"',
        'tags: ["ddd", "c++"]',
        "status: draft",
        "language: en",
        "created: 2026-01-02T03:04:05.678Z",
        "updated: 2026-02-03T04:05:06.000Z",
        "---",
        "",
      ].join("\n"),
    );
  });

  it("says null for what the note has not, and its description when it has one", () => {
    const bare = frontMatter({ ...NOTE, folder: null, tags: [], status: null });
    expect(bare).toContain("folder: null\n");
    expect(bare).toContain("tags: []\n");
    expect(bare).toContain("status: null\n");
    expect(frontMatter({ ...NOTE, description: "Short: sweet" })).toContain(
      'title: "Event Sourcing"\ndescription: "Short: sweet"\n',
    );
  });

  it("quotes what YAML would read otherwise, letters of any language as they are", () => {
    const tricky = frontMatter({ ...NOTE, title: 'Say "yes": #1 \\ done\n\tnext\u2028', folder: "Нотатки/Č" });
    expect(tricky).toContain('title: "Say \\"yes\\": #1 \\\\ done\\n\\tnext\\u2028"\n');
    expect(tricky).toContain('folder: "Нотатки/Č"\n');
  });
});

describe("the file", () => {
  it("is the front matter, a blank line and the text, ending in a new line", () => {
    expect(noteMarkdown(NOTE).endsWith("---\n\n## Why\n\nBecause.\n")).toBe(true);
    expect(noteMarkdown({ ...NOTE, content: "" }).endsWith("---\n\n")).toBe(true);
  });

  it("is named after the slug, a version in another language with it", () => {
    expect(markdownFileName(NOTE)).toBe("event-sourcing.md");
    const version = { ...NOTE, language: "uk" as const, title: "Події" };
    expect(markdownFileName(version)).toBe("event-sourcing.uk.md");
    expect(frontMatter(version)).toContain('title: "Події"\n');
    expect(frontMatter(version)).toContain("language: uk\n");
  });
});
