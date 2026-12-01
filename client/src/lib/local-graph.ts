import { walkTokens, type Token, type Tokens } from "marked";

import { lexMarkdown } from "./markdown";
import { linkKind } from "./prose";
import type { Backlink, TreeNote } from "./types";

// A note's neighbourhood, for the small graph under it: the notes it links
// to and the notes that link to it, one hop out. Nothing new is asked of
// the server. The links out are read from the note's text with the same
// lexer that draws it — so a link in code is no link, as for the server's
// backlinks (vault/links.py) — and resolved against the vault's tree, which
// holds exactly the notes the reader may see. The links in are the
// "Linked from" list the page already has.

/** The note an internal path names, as links.py reads one: `/slug`,
 *  `/slug#part`, `/slug?x`, `/<uuid>`, the old `/notes/<key>`. */
export function noteKeyOf(href: string): string | null {
  if (linkKind(href) !== "internal") return null;
  const path = href.split(/[?#]/, 1)[0]!.replace(/\/$/, "");
  const match = /^\/(?:notes\/)?([^/]+)$/.exec(path);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return match[1]!;
  }
}

const HTML_HREF = /<a\s(?:[^>]*?\s)?href\s*=\s*["']?([^"'\s>]+)/gi;

/** The notes a text links to, by key, first link first: inline, by
 *  reference, or an HTML anchor — what a reader sees as a link. */
export function linkedKeys(content: string): string[] {
  const keys = new Set<string>();
  const add = (href: string | null | undefined) => {
    const key = href ? noteKeyOf(href) : null;
    if (key) keys.add(key);
  };
  walkTokens(lexMarkdown(content), (token: Token) => {
    if (token.type === "link") add((token as Tokens.Link).href);
    else if (token.type === "html") for (const m of (token as Tokens.HTML).raw.matchAll(HTML_HREF)) add(m[1]);
  });
  return [...keys];
}

/** A node of the small graph: the note itself, or one beside it. */
export interface LocalNode {
  id: string;
  slug: string;
  title: string;
  folder: string | null;
  /** The note itself; one it links to; one linking to it; or both ways. */
  relation: "self" | "out" | "in" | "both";
}

export interface LocalEdge {
  source: string;
  target: string;
}

type Place = Pick<TreeNote, "id" | "slug" | "title" | "folder">;

/**
 * The note and its neighbours, one edge to each — a note that links back is
 * one neighbour, both ways. Keys that name no note the reader may see (gone,
 * private, mistyped) and the note's links to itself are left out.
 */
export function localGraph(
  note: Place,
  outgoing: readonly string[],
  backlinks: readonly Backlink[],
  vault: readonly TreeNote[],
): { nodes: LocalNode[]; edges: LocalEdge[] } {
  const byKey = new Map<string, TreeNote>();
  for (const n of vault) {
    byKey.set(n.slug, n);
    byKey.set(n.id.toLowerCase(), n);
  }
  const around = new Map<string, LocalNode>();
  const meet = (other: Place, relation: "out" | "in") => {
    if (other.id === note.id) return;
    const known = around.get(other.id);
    if (known) {
      if (known.relation !== relation) known.relation = "both";
      return;
    }
    around.set(other.id, { id: other.id, slug: other.slug, title: other.title, folder: other.folder, relation });
  };
  for (const key of outgoing) {
    const target = byKey.get(key) ?? byKey.get(key.toLowerCase());
    if (target) meet(target, "out");
  }
  for (const link of backlinks) meet(link, "in");

  const self: LocalNode = { id: note.id, slug: note.slug, title: note.title, folder: note.folder, relation: "self" };
  const nodes = [self, ...around.values()];
  const edges = [...around.values()].map((n) =>
    n.relation === "in" ? { source: n.id, target: note.id } : { source: note.id, target: n.id },
  );
  return { nodes, edges };
}
