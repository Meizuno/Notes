// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  currentLocale,
  formatInstant,
  LOCALES,
  MESSAGES,
  plural,
  pluralForms,
  setLocale,
  t,
} from "../i18n";

type Tree = { [key: string]: string | Tree };

/** Every leaf of a catalogue as "dotted.key" → its words. */
function leaves(tree: Tree, prefix = ""): Map<string, string> {
  const found = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") found.set(path, value);
    else for (const [k, v] of leaves(value, path)) found.set(k, v);
  }
  return found;
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const PLURAL_FORMS = new Set(["zero", "one", "two", "few", "many", "other"]);

afterEach(() => setLocale("en"));

describe("the catalogues", () => {
  const english = leaves(MESSAGES.en as unknown as Tree);

  for (const locale of LOCALES) {
    const catalogue = leaves(MESSAGES[locale] as unknown as Tree);

    it(`${locale}: has every key English has, and no other`, () => {
      // Plural forms are the one place a language may have keys English has
      // not (few, many); everything else is the same tree.
      const plain = (keys: Iterable<string>) =>
        [...keys].filter((k) => !PLURAL_FORMS.has(k.split(".").at(-1) ?? "")).sort();
      expect(plain(catalogue.keys())).toEqual(plain(english.keys()));
    });

    it(`${locale}: says the same placeholders as English`, () => {
      for (const [key, words] of catalogue) {
        const base = english.get(key) ?? english.get(key.replace(/\.\w+$/, ".other"));
        expect(placeholders(words), key).toEqual(placeholders(base ?? ""));
      }
    });

    it(`${locale}: has every plural form the language uses`, () => {
      const forms = pluralForms(locale);
      const counted = new Set([...english.keys()].filter((k) => k.endsWith(".other")).map((k) => k.slice(0, -6)));
      for (const key of counted) {
        for (const form of forms) {
          // Intl's "other" is always there; "one" is required by the type.
          expect(catalogue.has(`${key}.${form}`) || form === "zero", `${key}.${form}`).toBe(true);
        }
      }
    });
  }
});

describe("t and plural", () => {
  it("fill placeholders and follow the language", () => {
    expect(t("note.updated", { date: "today" })).toBe("Updated today");
    setLocale("uk");
    expect(currentLocale()).toBe("uk");
    expect(t("note.updated", { date: "сьогодні" })).toBe("Оновлено сьогодні");
  });

  it("count in the reader's grammar", () => {
    setLocale("uk");
    expect([1, 3, 5, 21].map((n) => plural("search.found", n))).toEqual([
      "1 нотатка",
      "3 нотатки",
      "5 нотаток",
      "21 нотатка",
    ]);
    setLocale("cs");
    expect([1, 3, 5].map((n) => plural("search.found", n))).toEqual(["1 poznámka", "3 poznámky", "5 poznámek"]);
    expect(plural("home.inFolders", 3, { notes: plural("home.notes", 12) })).toBe("12 poznámek ve 3 složkách");
  });

  it("fall back to the key for a gap, never to nothing", () => {
    expect(t("no.such.key")).toBe("no.such.key");
  });

  it("switching says so on the page: <html lang> and the cookie", () => {
    setLocale("cs");
    expect(document.documentElement.lang).toBe("cs");
    expect(document.cookie).toContain("locale=cs");
  });

  it("dates are in the page's language", () => {
    setLocale("uk");
    expect(formatInstant("2026-11-29T12:00:00Z")).toContain("листопада");
    setLocale("cs");
    expect(formatInstant("2026-11-29T12:00:00Z")).toContain("listopadu");
  });
});
