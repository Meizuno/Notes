import type { Token } from "marked";

import { headingAnchor, headingText } from "./markdown";
import { repeatsTitle, type SectionNode, type SectionTree } from "./markdown-sections";

// "On this page": a note's outline, and which part of it is being read. Pure,
// so both rules are unit tests; the measuring and the scrolling are useToc's.
//
// The outline is read off the section tree the note view renders, not off the
// source text, so it lists exactly the headings on the page, with the anchors
// they were drawn with, in whichever language version is shown. A ```chart, a
// ```mermaid diagram or a code block is a single block to that tree, whatever
// its lines look like, and a heading inside a quote or a list is the quote's,
// not a section — neither reaches the outline.

export interface TocEntry {
  /** The heading's anchor (lib/markdown.ts's slug): what the address's #hash says. */
  id: string;
  /** The heading as it reads, its markup dropped. */
  text: string;
  /** 0 for the outer tier of the outline, 1 for the tier under it. */
  depth: number;
  /** The section's document-order index, the number its fold marker goes by. */
  index: number;
  /** The sections around it, outermost first: what has to be open for it to show. */
  within: number[];
}

/** With fewer entries than this the note is short enough to read without one. */
export const TOC_MIN_ENTRIES = 3;

// Deeper headings are the detail of a section, not a way into the note.
const DEEPEST_LEVEL = 3;

/**
 * The headings worth listing, in document order, in two tiers at most.
 *
 * A note opens with `# <its title>` as a rule, which the page shows once
 * already (repeatsTitle), and uses `##` for its sections and `###` under
 * them — so the outline is, as a rule, its h2s with the h3s under them. An h1
 * that is not the title is a top-level section of its own (a note pasted from
 * a document that numbers its parts with `#`): leaving it out would skip whole
 * parts of the note, so it counts, and the tiers move up a level — h1 outer,
 * h2 inner.
 *
 * A single heading whose section holds every other one is the title in all
 * but name — a version whose `#` line was not translated with its title, an
 * opening heading worded apart from it — and listing it would only push the
 * real sections down a tier. It is left out, as the title is. So is a heading
 * without words to show or an anchor to link.
 */
export function noteOutline(tree: SectionTree<Token>, title?: string): TocEntry[] {
  const found: { section: SectionNode<Token>; within: number[] }[] = [];
  const walk = (sections: SectionNode<Token>[], within: number[]) => {
    for (const section of sections) {
      found.push({ section, within });
      walk(section.children, [...within, section.index]);
    }
  };
  walk(tree.sections, []);

  let listed = found.filter(
    ({ section }) =>
      section.level <= DEEPEST_LEVEL &&
      !(title && repeatsTitle(section.heading, title)) &&
      !!headingAnchor(section.heading) &&
      !!headingText(section.heading),
  );
  for (;;) {
    const outer = listed[0];
    const holdsTheRest =
      !!outer &&
      listed.length > 1 &&
      listed.slice(1).every(({ within }) => within.includes(outer.section.index));
    if (!holdsTheRest) break;
    listed = listed.slice(1);
  }
  const tiers = [...new Set(listed.map(({ section }) => section.level))].sort((a, b) => a - b).slice(0, 2);

  return listed
    .filter(({ section }) => tiers.includes(section.level))
    .map(({ section, within }) => ({
      id: headingAnchor(section.heading)!,
      text: headingText(section.heading),
      depth: tiers.indexOf(section.level),
      index: section.index,
      within,
    }));
}

/** An outer entry and the inner ones under it — `entry` is null for inner ones before the first outer one. */
export interface TocGroup {
  entry: TocEntry | null;
  children: TocEntry[];
}

/** The outline as nested lists, so a screen reader hears its tiers as a sighted reader sees them. */
export function nestOutline(entries: readonly TocEntry[]): TocGroup[] {
  const groups: TocGroup[] = [];
  for (const entry of entries) {
    if (entry.depth === 0) groups.push({ entry, children: [] });
    else if (groups.length) groups[groups.length - 1]!.children.push(entry);
    else groups.push({ entry: null, children: [entry] });
  }
  return groups;
}

/** Where the reader is, in viewport pixels. */
export interface ReadingPosition {
  /** How far down the viewport a heading has to come to count as reached. */
  line: number;
  /** The viewport's height when the page has been scrolled to its very end; null otherwise. */
  end: number | null;
}

/**
 * Which entry is being read, from where each heading's top sits in the
 * viewport (`tops`, null for a heading hidden in a folded section): the last
 * one that has come up to the reading line. -1 while the reader is still
 * above the first.
 *
 * The last few sections of a note may be too short to ever bring their
 * heading up to the line, however far the page scrolls; once it has scrolled
 * to its end, the last heading in view is the one being read.
 */
export function currentEntry(tops: readonly (number | null)[], at: ReadingPosition): number {
  let current = -1;
  for (let i = 0; i < tops.length; i++) {
    const top = tops[i];
    if (top === null || top === undefined) continue;
    if (top <= at.line || (at.end !== null && top < at.end)) current = i;
  }
  return current;
}
