import { reactive } from "vue";

import cs from "../locales/cs";
import en, { type Plural } from "../locales/en";
import uk from "../locales/uk";

// Forma's small i18n layer rather than a library: a dotted-key lookup,
// {placeholders}, and counted nouns through Intl.PluralRules. The interface
// is a few hundred words; vue-i18n would be most of the code it shipped.

export const MESSAGES = { en, uk, cs };
export type Locale = keyof typeof MESSAGES;
export const LOCALES = Object.keys(MESSAGES) as Locale[];

/** Each language in itself — a picker lists them as their readers know them. */
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", uk: "Українська", cs: "Čeština" };

// Registered locally in lib/flags.ts. The British flag stands in for English:
// flags belong to countries, not languages, so this is a convention.
export const LOCALE_FLAGS: Record<Locale, string> = { en: "i-locale-en", uk: "i-locale-uk", cs: "i-locale-cs" };

const INTL_TAG: Record<Locale, string> = { en: "en-GB", uk: "uk-UA", cs: "cs-CZ" };

// A cookie rather than localStorage, as in Forma: the server can read it too,
// which is how it will know which language to give a note in. Not HttpOnly —
// the page reads it — and it holds no secret.
const COOKIE = "locale";
const ONE_YEAR = 60 * 60 * 24 * 365;

export function isLocale(value: string | null | undefined): value is Locale {
  return !!value && Object.hasOwn(MESSAGES, value);
}

function readCookie(): Locale | null {
  // Guarded: tests load this module where there is no document.
  if (typeof document === "undefined") return null;
  const hit = document.cookie.split("; ").find((c) => c.startsWith(`${COOKIE}=`));
  const value = hit?.slice(COOKIE.length + 1);
  return isLocale(value) ? value : null;
}

function writeCookie(locale: Locale): void {
  if (typeof document === "undefined") return;
  document.cookie = `${COOKIE}=${locale}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax`;
}

/** The saved choice, else the browser's first language we have, else English. */
export function detectLocale(): Locale {
  const saved = readCookie();
  if (saved) return saved;
  if (typeof navigator === "undefined") return "en";
  for (const tag of navigator.languages ?? [navigator.language]) {
    const base = tag.toLowerCase().split("-")[0];
    if (isLocale(base)) return base;
  }
  return "en";
}

const state = reactive({ locale: detectLocale() });

export function currentLocale(): Locale {
  return state.locale;
}

export function setLocale(locale: Locale): void {
  state.locale = locale;
  writeCookie(locale);
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

/** On boot: <html lang> says the language the page is read in, for screen
 *  readers and hyphenation, not the "en" index.html was written with. */
export function initLocale(): void {
  document.documentElement.lang = state.locale;
}

function walk(locale: Locale, key: string): unknown {
  let node: unknown = MESSAGES[locale];
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

function lookup(locale: Locale, key: string): string | undefined {
  const node = walk(locale, key);
  return typeof node === "string" ? node : undefined;
}

function fill(raw: string, vars?: Record<string, string | number>): string {
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/**
 * A dotted key in the reader's language, {placeholders} filled. Reading
 * state.locale here is what re-renders every component using t() when the
 * language changes. A key missing from a catalogue falls back to English,
 * and then to the key itself, so a gap shows rather than a blank.
 */
export function t(key: string, vars?: Record<string, string | number>): string {
  return fill(lookup(state.locale, key) ?? lookup("en", key) ?? key, vars);
}

/**
 * A counted noun in the reader's grammar: English has two forms, Ukrainian
 * and Czech three or four (1 нотатка, 2 нотатки, 5 нотаток). Intl knows which
 * form a number takes; the catalogue has a string for each form it needs.
 */
export function plural(key: string, n: number, vars?: Record<string, string | number>): string {
  const form = new Intl.PluralRules(INTL_TAG[state.locale]).select(n);
  const raw =
    lookup(state.locale, `${key}.${form}`) ??
    lookup(state.locale, `${key}.other`) ??
    lookup("en", `${key}.other`) ??
    key;
  return fill(raw, { n, ...vars });
}

/** The plural categories a language uses, for the catalogue test. */
export function pluralForms(locale: Locale): Intl.LDMLPluralRule[] {
  return new Intl.PluralRules(INTL_TAG[locale]).resolvedOptions().pluralCategories;
}

/** A moment from the server as a date — "29 November 2026", "29 листопада
 *  2026 р." — in the language the page is read in, not the browser's. */
export function formatInstant(iso: string): string {
  return new Intl.DateTimeFormat(INTL_TAG[state.locale], {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));
}

/** Names as a sentence lists them — "Alice, Bob and Carol", "Alice, Bob і
 *  Carol" — in the language the page is read in. */
export function formatList(items: string[]): string {
  return new Intl.ListFormat(INTL_TAG[state.locale], { style: "long", type: "conjunction" }).format(items);
}

/** A moment from the server with its time of day — "1 December 2026, 14:05" —
 *  for when the date alone is not enough: a note's history. */
export function formatMoment(iso: string): string {
  return new Intl.DateTimeFormat(INTL_TAG[state.locale], {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

// The largest unit that fits, in seconds: "3 hours ago" rather than "180
// minutes ago".
const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/** How long ago a moment from the server was — "5 minutes ago", "вчора",
 *  "před 2 dny" — in the language the page is read in. Under a minute is "now". */
export function formatRelative(iso: string, now: number = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const format = new Intl.RelativeTimeFormat(INTL_TAG[state.locale], { numeric: "auto" });
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
  }
  return format.format(0, "second");
}

export type { Plural };
