"""What a search engine and a link preview are told.

The client is a single page: the HTML that leaves this server is the built
index.html, and everything a reader sees is drawn by JavaScript afterwards.
A crawler that does not run the script sees only what is in that file — so
for a note anybody may read (PUBLIC, or shared by link) the server writes the
note's own head into it and its content, sanitized, into the mount point.

The tags are the Nuxt app's: app.vue's site-wide og:image, index.vue's home
head, [id].vue's note head. index.html marks the replaceable parts:

    <!--notes:head--> … <!--/notes:head-->   the default (home) head
    <div id="app"><!--notes:app--></div>     the mount point
"""

import re
from collections.abc import Callable, Iterable, Sequence
from html import escape
from typing import Final

import nh3
from markdown_it import MarkdownIt
from markdown_it.renderer import RendererHTML
from markdown_it.rules_core import StateCore
from markdown_it.rules_inline import StateInline
from markdown_it.token import Token
from markdown_it.utils import EnvType, OptionsDict
from mdit_py_plugins.dollarmath import dollarmath_plugin
from mdit_py_plugins.footnote import footnote_plugin
from starlette.requests import Request

from notes.files.models import FILES_PATH
from notes.shared.callouts import read_callout
from notes.shared.charts import Chart, is_chart_info, parse_chart
from notes.shared.diagrams import Diagram, is_mermaid_info, read_diagram
from notes.shared.formulas import read_inline_math
from notes.shared.text import iso
from notes.vault.models import Note, NoteSummary, Visibility

HEAD_OPEN: Final = "<!--notes:head-->"
HEAD_CLOSE: Final = "<!--/notes:head-->"
APP_MARK: Final = "<!--notes:app-->"
# What index.html opens with; a note page swaps in its version's language.
HTML_LANG: Final = '<html lang="en">'

SITE_TITLE: Final = "Notes"
HOME_DESCRIPTION: Final = (
    "A self-hosted notes vault — browse a force-directed graph or a folder "
    "tree of every public note."
)
HOME_OG_DESCRIPTION: Final = "A self-hosted notes vault."

# public/og-image.png: a screenshot of the vault graph.
OG_IMAGE: Final = "og-image.png"
OG_IMAGE_WIDTH: Final = 1277
OG_IMAGE_HEIGHT: Final = 1157
OG_IMAGE_ALT: Final = "The Notes vault, visualized as a force-directed graph"


def _attr(value: str) -> str:
    return escape(value, quote=True)


def origin_of(request: Request, configured: str) -> str:
    """The site's origin, no trailing slash: NOTES_SITE_URL, or — in dev,
    where it is unset — worked out from the request the way the Nuxt
    sitemap did."""
    if configured:
        return configured.rstrip("/")
    headers = request.headers
    host = headers.get("x-forwarded-host") or headers.get("host") or "localhost:3000"
    proto = headers.get("x-forwarded-proto") or (
        "http" if host.startswith("localhost") else "https"
    )
    return f"{proto}://{host}"


def _site_wide(origin: str) -> list[str]:
    """app.vue's og:image block — only with a configured origin, because an
    og:image must be absolute."""
    if not origin:
        return []
    return [
        f'<meta property="og:image" content="{_attr(f"{origin}/{OG_IMAGE}")}">',
        '<meta property="og:image:type" content="image/png">',
        f'<meta property="og:image:width" content="{OG_IMAGE_WIDTH}">',
        f'<meta property="og:image:height" content="{OG_IMAGE_HEIGHT}">',
        f'<meta property="og:image:alt" content="{_attr(OG_IMAGE_ALT)}">',
        '<meta name="twitter:card" content="summary_large_image">',
    ]


def home_head(origin: str) -> str:
    """index.vue's head. `origin` is NOTES_SITE_URL (empty in dev, which
    leaves the absolute-URL tags out, as the Nuxt app did)."""
    tags = [
        f"<title>{SITE_TITLE}</title>",
        f'<meta name="description" content="{_attr(HOME_DESCRIPTION)}">',
        f'<meta property="og:title" content="{SITE_TITLE}">',
        f'<meta property="og:description" content="{_attr(HOME_OG_DESCRIPTION)}">',
        '<meta property="og:type" content="website">',
    ]
    if origin:
        tags.append(f'<meta property="og:url" content="{_attr(origin)}">')
    tags.append('<meta name="robots" content="index, follow">')
    if origin:
        tags.append(f'<link rel="canonical" href="{_attr(origin)}/">')
    return "\n    ".join(tags + _site_wide(origin))


def note_head(note: Note, origin: str) -> str:
    """[id].vue's head. The canonical is always the friendly slug, even when
    the page was reached by its UUID, so the two URLs fold into one result.
    A PROTECTED or PRIVATE note that is shared by link is readable but asks
    not to be indexed."""
    title = _attr(note.title)
    canonical = f"{origin}/{note.slug}" if origin else ""
    tags = [f"<title>{title}</title>"]
    if note.description:
        tags.append(f'<meta name="description" content="{_attr(note.description)}">')
    tags.append(f'<meta property="og:title" content="{title}">')
    if note.description:
        tags.append(
            f'<meta property="og:description" content="{_attr(note.description)}">'
        )
    tags.append('<meta property="og:type" content="article">')
    for tag in note.tags:
        tags.append(f'<meta property="article:tag" content="{_attr(tag)}">')
    if canonical:
        tags.append(f'<meta property="og:url" content="{_attr(canonical)}">')
    indexable = note.visibility is Visibility.PUBLIC
    robots = "index, follow" if indexable else "noindex, nofollow"
    tags.append(f'<meta name="robots" content="{robots}">')
    if canonical:
        own = _attr(version_url(note, canonical, note.language))
        tags.append(f'<link rel="canonical" href="{own}">')
        # Every version, by the address that serves it, so a search engine
        # shows each reader theirs; x-default is the note as written.
        if len(note.languages) > 1:
            for language in note.languages:
                href = _attr(version_url(note, canonical, language))
                tags.append(
                    f'<link rel="alternate" hreflang="{language}" href="{href}">'
                )
            tags.append(
                '<link rel="alternate" hreflang="x-default"'
                f' href="{_attr(canonical)}">'
            )
    # The note's own picture when it has one, else the site's.
    picture = _note_picture(note.content, origin)
    return "\n    ".join(tags + (picture or _site_wide(origin)))


def version_url(note: Note, canonical: str, language: str) -> str:
    """The address of the note's version in `language`: the note's own URL
    for the original, `?lang=` for a translation."""
    if language == note.original_language:
        return canonical
    return f"{canonical}?lang={language}"


# ── The pre-rendered content ─────────────────────────────────────────────────


def chart_table(chart: Chart) -> str:
    """A chart as a crawler can read it: its numbers as a table, the title as
    the caption — the table the client shows under the picture. Every word is
    the note's, so every word is escaped."""
    unit = f" ({chart.unit})" if chart.unit else ""
    caption = f"<caption>{escape(chart.title)}</caption>" if chart.title else ""
    head = "".join(f"<th>{escape(name + unit)}</th>" for name in chart.columns)
    body = "".join(
        "<tr>" + "".join(f"<td>{escape(cell)}</td>" for cell in row) + "</tr>"
        for row in chart.rows
    )
    return (
        f"<table>{caption}<thead><tr><th>{escape(chart.label)}</th>{head}</tr>"
        f"</thead><tbody>{body}</tbody></table>\n"
    )


def diagram_list(diagram: Diagram) -> str:
    """A diagram as a crawler can read it: the text version the client shows
    under the picture — a flowchart's links, a sequence's messages in order —
    as a list, the title above it. Every word is the note's, so every word is
    escaped."""
    title = f"<p><strong>{escape(diagram.title)}</strong></p>" if diagram.title else ""
    tag = "ol" if diagram.kind == "sequence" else "ul"
    items = "".join(f"<li>{escape(line)}</li>" for line in diagram.lines)
    return f"{title}<{tag}>{items}</{tag}>\n"


def _fence(
    self: RendererHTML,
    tokens: Sequence[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    """A fenced block: a chart's table, a diagram's text version, or — for
    any other block, and for a chart or a diagram the client would not draw
    — markdown-it's own code block."""
    token = tokens[idx]
    if is_chart_info(token.info):
        chart = parse_chart(token.content)
        if chart is not None:
            return chart_table(chart)
    if is_mermaid_info(token.info):
        diagram = read_diagram(token.content)
        if diagram is not None:
            return diagram_list(diagram)
    return self.fence(tokens, idx, options, env)


# ── Footnotes, callouts and math ─────────────────────────────────────────────
#
# What the client draws on top of GitHub's Markdown, given to a crawler as
# plain HTML that the allowlist below already lets through:
#
# - footnotes (mdit-py-plugins): a reference is its number, raised; the
#   notes are a list at the end, under a rule, in the client's order — as
#   referred to, then any never referred to. No ids or links between them:
#   the allowlist keeps no id, and a crawler reads the list where it is.
# - a callout (shared/callouts.py) is the quote it is written as, its type
#   a bold label at its start: "**Tip:** title". A fold is open.
# - math (shared/formulas.py, by the client's rules; mdit-py-plugins finds
#   the $$ blocks) is its TeX as code — the words a search engine can index.
#   KaTeX is the client's, and markdown-it has no MathML of its own.


def _footnote_ref(
    self: RendererHTML,
    tokens: Sequence[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    return f"<sup>{tokens[idx].meta['id'] + 1}</sup>"


def _nothing(
    self: RendererHTML,
    tokens: Sequence[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    return ""


def _fixed(html: str) -> Callable[..., str]:
    """A rule that always writes the same HTML."""

    def render(
        self: RendererHTML,
        tokens: Sequence[Token],
        idx: int,
        options: OptionsDict,
        env: EnvType,
    ) -> str:
        return html

    return render


def _code(
    self: RendererHTML,
    tokens: Sequence[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    return f"<code>{escape(tokens[idx].content)}</code>"


def _code_block(
    self: RendererHTML,
    tokens: Sequence[Token],
    idx: int,
    options: OptionsDict,
    env: EnvType,
) -> str:
    return f"<pre><code>{escape(tokens[idx].content.strip())}</code></pre>\n"


def _footnote_labels(state: StateCore) -> None:
    """Match footnote labels case aside, as the client does: the definitions'
    are folded once they are read, a reference's as it is (_footnote_ref_rule).
    """
    data = state.env.get("footnotes")
    if not data:
        return
    data["refs"] = {key.lower(): number for key, number in data["refs"].items()}
    for token in state.tokens:
        if token.type == "footnote_reference_open":
            token.meta["label"] = token.meta["label"].lower()


def _footnote_ref_rule(state: StateInline, silent: bool) -> bool:
    """`[^label]` to a footnote the note defines: the plugin's rule, its label
    matched in lower case."""
    found = re.match(r"\[\^([^\s\]]+)\]", state.src[state.pos : state.posMax])
    data = state.env.get("footnotes")
    if found is None or not data:
        return False
    label = found[1].lower()
    if f":{label}" not in data["refs"]:
        return False
    if not silent:
        number = data["refs"][f":{label}"]
        if number < 0:
            number = len(data["list"])
            data["list"][number] = {"label": label, "count": 0}
            data["refs"][f":{label}"] = number
        token = state.push("footnote_ref", "", 0)
        token.meta = {"id": number, "subId": data["list"][number]["count"]}
        token.meta["label"] = label
        data["list"][number]["count"] += 1
    state.pos += found.end()
    return True


def _unused_footnotes(state: StateCore) -> None:
    """List the footnotes nothing refers to as well, after the others — the
    plugin leaves them out; the client lists them."""
    data = state.env.get("footnotes")
    if not data:
        return
    for key, number in data["refs"].items():
        if number < 0:
            data["refs"][key] = len(data["list"])
            data["list"][len(data["list"])] = {"label": key[1:], "count": 0}


def _callout_markers(state: StateCore) -> None:
    """Take a callout's marker line out of its quote's first paragraph,
    before that is read as inline Markdown; its title stays."""
    tokens = state.tokens
    for i, token in enumerate(tokens[:-2]):
        if token.type != "blockquote_open" or tokens[i + 1].type != "paragraph_open":
            continue
        inline = tokens[i + 2]
        callout = read_callout(inline.content)
        if callout is None:
            continue
        rest = inline.content[callout.length :]
        inline.content = "\n".join(part for part in (callout.title, rest) if part)
        inline.meta = {**inline.meta, "callout": callout.label}


def _callout_labels(state: StateCore) -> None:
    """Put a callout's type at the start of its first paragraph, in bold."""
    for token in state.tokens:
        label = token.meta.get("callout") if token.type == "inline" else None
        if not label:
            continue
        opening = Token("strong_open", "strong", 1)
        text = Token("text", "", 0)
        text.content = f"{label}:"
        closing = Token("strong_close", "strong", -1)
        after = Token("text", "", 0)
        after.content = " " if token.content else ""
        token.children = [opening, text, closing, after, *(token.children or [])]


def _inline_math(state: StateInline, silent: bool) -> bool:
    """`$…$` and `$$…$$` by the client's rules (shared/formulas.py), in
    place of the plugin's, which read a price differently."""
    found = read_inline_math(state.src[state.pos :])
    if found is None:
        return False
    if not silent:
        token = state.push(
            "math_inline_double" if found.display else "math_inline", "math", 0
        )
        token.content = found.tex
        token.markup = "$$" if found.display else "$"
    state.pos += len(found.raw)
    return True


def _markdown() -> MarkdownIt:
    # CommonMark plus the two GFM extensions markdown-it carries (tables and
    # strikethrough), and what the client draws on top: footnotes, callouts
    # and math. Raw HTML is let through to the sanitizer, which is the one
    # place that decides what survives — as on the client.
    md = MarkdownIt("commonmark", {"html": True}).enable(["table", "strikethrough"])
    md.add_render_rule("fence", _fence)

    footnote_plugin(md, inline=False)
    md.core.ruler.after("block", "footnote_labels", _footnote_labels)
    md.inline.ruler.at("footnote_ref", _footnote_ref_rule)
    md.core.ruler.before("footnote_tail", "unused_footnotes", _unused_footnotes)
    md.add_render_rule("footnote_ref", _footnote_ref)
    md.add_render_rule("footnote_anchor", _nothing)
    md.add_render_rule("footnote_block_open", _fixed("<hr>\n<ol>\n"))
    md.add_render_rule("footnote_block_close", _fixed("</ol>\n"))
    md.add_render_rule("footnote_open", _fixed("<li>"))
    md.add_render_rule("footnote_close", _fixed("</li>\n"))

    md.core.ruler.before("inline", "callout_markers", _callout_markers)
    md.core.ruler.after("inline", "callout_labels", _callout_labels)

    dollarmath_plugin(
        md, allow_labels=False, allow_blank_lines=False, double_inline=True
    )
    md.inline.ruler.at("math_inline", _inline_math)
    md.add_render_rule("math_inline", _code)
    md.add_render_rule("math_inline_double", _code)
    md.add_render_rule("math_block", _code_block)
    return md


_MARKDOWN: Final = _markdown()

# What a note's HTML may contain, the same rules the client's DOMPurify
# applies: no script, style, iframe, object, embed, form or inputs, base,
# meta or link; no on* attributes (none are allowed at all); only http(s),
# mailto and relative URLs. A pasted image is a data: URL and so is dropped
# here — this copy is for crawlers, which do not need it; an uploaded one
# (/api/files/<id>) is kept, at the site's address. A table may have a
# caption: a chart's title is one.
_TAGS: Final = frozenset(
    {
        "a", "abbr", "b", "blockquote", "br", "caption", "code", "dd", "del",
        "details", "div", "dl", "dt", "em", "h1", "h2", "h3", "h4", "h5", "h6",
        "hr", "i", "img", "kbd", "li", "mark", "ol", "p", "pre", "q", "s",
        "small", "span", "strong", "sub", "summary", "sup", "table", "tbody",
        "td", "tfoot", "th", "thead", "tr", "u", "ul",
    }
)  # fmt: skip
_ATTRIBUTES: Final = {
    "a": {"href", "title"},
    "img": {"src", "alt", "title", "width", "height"},
    "code": {"class"},
    "ol": {"start"},
    "td": {"align"},
    "th": {"align"},
}
_URL_SCHEMES: Final = frozenset({"http", "https", "mailto"})


def sanitize(html: str, origin: str = "") -> str:
    return nh3.clean(
        html,
        tags=set(_TAGS),
        attributes={tag: set(names) for tag, names in _ATTRIBUTES.items()},
        url_schemes=set(_URL_SCHEMES),
        link_rel="noopener noreferrer",
        strip_comments=True,
        attribute_filter=_absolute_files(origin),
    )


def _absolute_files(origin: str) -> Callable[[str, str, str], str | None]:
    """An uploaded image, `/api/files/<id>` in the note, at the site's
    origin in the page — a Markdown image and an <img> alike. The note keeps
    the path alone, so its text is the same wherever the app is served."""

    def absolute(element: str, attribute: str, value: str) -> str | None:
        uploaded = element == "img" and attribute == "src"
        if origin and uploaded and value.startswith(FILES_PATH):
            return f"{origin}{value}"
        return value

    return absolute


def first_image(content: str) -> tuple[str, str] | None:
    """The first picture a note shows that a link preview could fetch — an
    uploaded one, or one at an http(s) address; never a data: URI — as its
    address and alt text. Read as Markdown, so code is not a picture."""
    for block in _MARKDOWN.parse(content):
        for token in block.children or ():
            if token.type != "image":
                continue
            src = str(token.attrGet("src") or "")
            if src.startswith((FILES_PATH, "https://", "http://")):
                return src, token.content
    return None


def _note_picture(content: str, origin: str) -> list[str]:
    """og:image for a note that shows a picture, in place of the site's own
    — absolute, as an og:image must be, so an uploaded one needs the origin."""
    found = first_image(content)
    if found is None:
        return []
    src, alt = found
    if src.startswith(FILES_PATH):
        if not origin:
            return []
        src = f"{origin}{src}"
    tags = [f'<meta property="og:image" content="{_attr(src)}">']
    if alt.strip():
        tags.append(f'<meta property="og:image:alt" content="{_attr(alt.strip())}">')
    tags.append('<meta name="twitter:card" content="summary_large_image">')
    return tags


def render_markdown(content: str, origin: str = "") -> str:
    """A note's markdown as HTML that is safe to put in the page. With the
    site's origin, an uploaded image's root-absolute path is made absolute."""
    return sanitize(_MARKDOWN.render(content), origin)


def prerender(note: Note, origin: str = "") -> str:
    """What goes inside the mount point for a crawler: the title and the
    note, sanitized. The client replaces it when it mounts."""
    body = render_markdown(note.content, origin)
    title = escape(note.title)
    return f'<article lang="{note.language}"><h1>{title}</h1>{body}</article>'


# ── robots.txt and sitemap.xml ───────────────────────────────────────────────


def robots(origin: str) -> str:
    """The Nuxt app's robots.txt: public note pages and the home page are
    crawlable; sign-in, the editor and the API are not."""
    return (
        "User-agent: *\n"
        "Disallow: /login\n"
        "Disallow: /new\n"
        "Disallow: /api/\n"
        "\n"
        f"Sitemap: {origin}/sitemap.xml\n"
    )


def _xml(text: str) -> str:
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&apos;")
    )


def sitemap(origin: str, pages: Iterable[NoteSummary]) -> str:
    """The home page, then every note the viewer may read, newest first —
    byte for byte the Nuxt sitemap's layout."""
    home = (
        "  <url>"
        f"<loc>{_xml(origin + '/')}</loc>"
        "<changefreq>daily</changefreq>"
        "<priority>1.0</priority>"
        "</url>"
    )
    notes = [
        "  <url>"
        f"<loc>{_xml(f'{origin}/{page.slug}')}</loc>"
        f"<lastmod>{iso(page.updated_at)}</lastmod>"
        "<changefreq>weekly</changefreq>"
        "<priority>0.8</priority>"
        "</url>"
        for page in pages
    ]
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join([home, *notes])
        + "\n</urlset>\n"
    )
