import { describe, expect, it } from "vitest";

import { MESSAGES } from "../i18n";
import { BUILTIN_TEMPLATES, fillPlaceholders, fromTemplate, placeholderValues } from "../templates";

// Starting a note from a template: the placeholders filled in on use, and
// what the form keeps of its own.

const NOW = new Date(2026, 10, 30, 9, 5);
const values = placeholderValues(NOW, "Sprint review");

describe("the placeholders", () => {
  it("are the local date, time and the note's title", () => {
    expect(values).toEqual({ date: "2026-11-30", time: "09:05", title: "Sprint review" });
  });

  it("are filled wherever they are, spaced and cased any way", () => {
    expect(fillPlaceholders("{{date}} · {{ time }} · {{TITLE}} · {{date}}", values)).toBe(
      "2026-11-30 · 09:05 · Sprint review · 2026-11-30",
    );
  });

  it("leave what they do not know, and single braces, as written", () => {
    expect(fillPlaceholders("{{author}} {date} {{ }} {{constructor}}", values)).toBe("{{author}} {date} {{ }} {{constructor}}");
  });
});

describe("a template chosen for a new note", () => {
  const form = { title: "", folder: "", tags: [] as string[] };

  it("titles the note by the template when its title has a placeholder", () => {
    const fields = fromTemplate(
      { title: "Meeting {{date}}", content: "# {{title}}\nOn {{date}}", folder: null, tags: ["meeting"] },
      form,
      NOW,
    );
    expect(fields).toEqual({
      title: "Meeting 2026-11-30",
      content: "# Meeting 2026-11-30\nOn 2026-11-30",
      folder: "",
      tags: ["meeting"],
    });
  });

  it("keeps a title already typed, and says it for {{title}}", () => {
    const fields = fromTemplate(
      { title: "Meeting {{date}}", content: "About {{title}}", folder: null, tags: [] },
      { ...form, title: "Kickoff" },
      NOW,
    );
    expect([fields.title, fields.content]).toEqual(["Kickoff", "About Kickoff"]);
  });

  it("does not give the new note a template's own name", () => {
    const fields = fromTemplate(
      { title: "Weekly review template", content: "x", folder: null, tags: [] },
      form,
      NOW,
    );
    expect(fields.title).toBe("");
  });

  it("brings an owner's template's folder and tags, without `template`", () => {
    const fields = fromTemplate(
      { title: "Weekly", content: "", folder: "Reviews/Weekly", tags: ["template", "review"] },
      { title: "", folder: "Inbox", tags: ["work", "review"] },
      NOW,
    );
    expect([fields.folder, fields.tags]).toEqual(["Reviews/Weekly", ["work", "review"]]);
    const placeless = fromTemplate({ title: "", content: "", folder: null, tags: [] }, { ...form, folder: "Inbox" }, NOW);
    expect(placeless.folder).toBe("Inbox");
  });
});

describe("the starters", () => {
  it("say only placeholders the app fills, the same ones in every language", () => {
    for (const { id } of BUILTIN_TEMPLATES) {
      const byLanguage = Object.values(MESSAGES).map((catalogue) => catalogue.templates.builtin[id]);
      for (const starter of byLanguage) {
        for (const text of [starter.title, starter.content]) {
          expect(fillPlaceholders(text, values), `${id}: ${text}`).not.toMatch(/\{\{/);
        }
        expect(starter.name.trim()).not.toBe("");
      }
      const used = byLanguage.map((s) => [...`${s.title}${s.content}`.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort());
      expect(new Set(used.map((u) => u.join())).size, id).toBe(1);
    }
  });
});
