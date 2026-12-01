"""The pre-render's markdown, without a server: what a crawler is given for a
note's content. The page around it is tested end to end in test_spa.py."""

import pytest

from notes.shared.api.seo import first_image, render_markdown

EVIL = "<img src=x onerror=alert(1)>"


def test_a_chart_becomes_a_table_of_its_numbers_with_the_title_as_caption() -> None:
    html = render_markdown(
        "Spending:\n\n```chart\ntype: bar\ntitle: Expenses by month\nunit: EUR\n"
        "Month, Food, Transport\nJan, 120, 40\nFeb, 90.5, 55\n```\n\nThe end."
    )
    assert html == (
        "<p>Spending:</p>\n"
        "<table><caption>Expenses by month</caption>"
        "<thead><tr><th>Month</th><th>Food (EUR)</th><th>Transport (EUR)</th></tr>"
        "</thead><tbody>"
        "<tr><td>Jan</td><td>120</td><td>40</td></tr>"
        "<tr><td>Feb</td><td>90.5</td><td>55</td></tr>"
        "</tbody></table>\n"
        "<p>The end.</p>\n"
    )


def test_a_chart_without_a_title_has_no_caption() -> None:
    html = render_markdown("```chart\ntype: line\nDay, Me\nMon, 1\n```")
    assert "<caption>" not in html
    assert "<th>Day</th><th>Me</th>" in html


def test_a_pie_is_a_table_of_its_first_series() -> None:
    html = render_markdown(
        "```chart\ntype: pie\nBrowser, Share, Ignored\n"
        "Firefox, 30, 1\nChrome, 70, 2\n```"
    )
    assert "<th>Browser</th><th>Share</th></tr>" in html
    assert "Ignored" not in html
    assert "<tr><td>Chrome</td><td>70</td></tr>" in html


def test_a_chart_in_a_quote_or_in_any_case_is_a_chart_too() -> None:
    html = render_markdown("> ```Chart\n> type: bar\n> X, Y\n> a, 1\n> ```")
    assert html.startswith("<blockquote>\n<table>")


def test_the_note_words_in_a_chart_are_text() -> None:
    html = render_markdown(
        f'```chart\ntype: bar\ntitle: {EVIL}\nunit: {EVIL}\n"{EVIL}", "{EVIL}"\n'
        f'"{EVIL}", 1\n```'
    )
    escaped = "&lt;img src=x onerror=alert(1)&gt;"
    assert "<img" not in html
    assert f"<caption>{escaped}</caption>" in html
    assert f"<th>{escaped}</th><th>{escaped} ({escaped})</th>" in html
    assert f"<td>{escaped}</td>" in html


def test_a_block_that_is_not_a_chart_stays_code() -> None:
    source = "type: bar\nMonth, Food\nJan, lots"
    html = render_markdown(f"```chart\n{source}\n```")
    assert html == f'<pre><code class="language-chart">{source}\n</code></pre>\n'


def test_other_code_blocks_are_untouched() -> None:
    assert render_markdown("```py\nx = '<b>'\n```") == (
        "<pre><code class=\"language-py\">x = '&lt;b&gt;'\n</code></pre>\n"
    )


def test_raw_html_may_bring_a_caption_and_nothing_with_it() -> None:
    html = render_markdown(
        '<table><caption onclick="x()">Hi<script>alert(1)</script></caption></table>'
    )
    assert "<caption>Hi</caption>" in html
    assert "onclick" not in html
    assert "script" not in html


def test_a_flowchart_becomes_the_list_of_its_links() -> None:
    html = render_markdown(
        "Flow:\n\n```mermaid\n---\ntitle: Publishing\n---\nflowchart LR\n"
        "  A[Write] -->|ready| B{Good?}\n  B --> C([Publish])\n  D((Alone))\n```"
    )
    assert html == (
        "<p>Flow:</p>\n"
        "<p><strong>Publishing</strong></p>"
        "<ul><li>Write → Good?: ready</li><li>Good? → Publish</li>"
        "<li>Alone</li></ul>\n"
    )


def test_a_sequence_becomes_the_list_of_its_messages_in_order() -> None:
    html = render_markdown(
        "> ```Mermaid\n> sequenceDiagram\n>   participant A as Alice\n"
        ">   A->>B: Hello\n>   B-->>A: Hi\n> ```"
    )
    assert html == (
        "<blockquote>\n<ol><li>Alice → B: Hello</li><li>B → Alice: Hi</li></ol>\n"
        "</blockquote>\n"
    )


def test_the_note_words_in_a_diagram_are_text() -> None:
    html = render_markdown(
        f"```mermaid\n---\ntitle: {EVIL}\n---\nflowchart LR\n"
        f'  A["{EVIL}"] -->|"{EVIL}"| B\n```'
    )
    escaped = "&lt;img src=x onerror=alert(1)&gt;"
    assert "<img" not in html
    assert f"<strong>{escaped}</strong>" in html
    assert f"<li>{escaped} → B: {escaped}</li>" in html


def test_a_diagram_the_client_would_not_draw_stays_code() -> None:
    for source in ("flowchart TD\n  A[oops", "pie\n  a: 1"):
        html = render_markdown(f"```mermaid\n{source}\n```")
        assert html.startswith('<pre><code class="language-mermaid">'), source


FILE = "/api/files/0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c"
SITE = "https://notes.example.com"


def test_an_uploaded_picture_is_at_the_sites_address() -> None:
    source = f'![A diagram]({FILE})\n\n<img src="{FILE}" alt="raw">'
    html = render_markdown(source, SITE)
    assert f'<img src="{SITE}{FILE}" alt="A diagram">' in html
    assert f'<img src="{SITE}{FILE}" alt="raw">' in html


def test_without_an_origin_the_path_stays_as_the_note_has_it() -> None:
    assert f'<img src="{FILE}" alt="x">' in render_markdown(f"![x]({FILE})")


def test_only_an_uploaded_picture_is_moved() -> None:
    html = render_markdown(
        "![a](https://cdn.example.com/a.png) ![b](/pic.png) [c](/api/files/x)", SITE
    )
    assert '<img src="https://cdn.example.com/a.png" alt="a">' in html
    assert '<img src="/pic.png" alt="b">' in html
    assert '<a href="/api/files/x"' in html


def test_the_first_picture_a_preview_could_fetch() -> None:
    content = (
        "```md\n![in code](https://example.com/code.png)\n```\n\n"
        "`![span](https://example.com/span.png)`\n\n"
        "![pasted](data:image/png;base64,AAAA) ![relative](pic.png)\n\n"
        f"Then ![The diagram]({FILE}) and ![later](https://example.com/later.png)"
    )
    assert first_image(content) == (FILE, "The diagram")
    assert first_image("![w](https://example.com/w.png)") == (
        "https://example.com/w.png",
        "w",
    )
    assert first_image("No pictures. ![p](data:image/png;base64,AAAA)") is None


# ── Footnotes, callouts and math ─────────────────────────────────────────────


def test_footnotes_are_raised_numbers_and_a_list_at_the_end() -> None:
    html = render_markdown(
        "Cites b[^b], then a.[^a] Again b[^B]; and x[^x].\n\n"
        "[^a]: Alpha, with a [link](/other).\n"
        "[^b]: Beta.\n"
        "[^unused]: Never cited.\n\n"
        "After."
    )
    assert html == (
        "<p>Cites b<sup>1</sup>, then a.<sup>2</sup> Again b<sup>1</sup>; "
        "and x[^x].</p>\n"
        "<p>After.</p>\n"
        "<hr>\n<ol>\n"
        "<li><p>Beta.</p>\n</li>\n"
        '<li><p>Alpha, with a <a href="/other" rel="noopener noreferrer">link</a>.'
        "</p>\n</li>\n"
        "<li><p>Never cited.</p>\n</li>\n"
        "</ol>\n"
    )


def test_a_footnote_is_not_read_inside_code_and_its_words_are_text() -> None:
    html = render_markdown(f"`[^1]` x[^1]\n\n[^1]: {EVIL}")
    assert "<code>[^1]</code> x<sup>1</sup>" in html
    assert "onerror" not in html


def test_a_callout_is_a_quote_with_its_type_as_a_bold_label() -> None:
    assert render_markdown("> [!NOTE]\n> Worth knowing.") == (
        "<blockquote>\n<p><strong>Note:</strong> Worth knowing.</p>\n</blockquote>\n"
    )
    assert render_markdown("> [!tip]- A *title*\n> Body.") == (
        "<blockquote>\n<p><strong>Tip:</strong> A <em>title</em>\nBody.</p>\n"
        "</blockquote>\n"
    )
    assert render_markdown("> [!question]\n>\n> - a list") == (
        "<blockquote>\n<p><strong>Question:</strong></p>\n<ul>\n<li>a list</li>\n"
        "</ul>\n</blockquote>\n"
    )


def test_a_quote_that_is_not_a_callout_is_left_alone() -> None:
    assert render_markdown("> Not [!NOTE] at the start.") == (
        "<blockquote>\n<p>Not [!NOTE] at the start.</p>\n</blockquote>\n"
    )
    assert "<strong>" not in render_markdown("> [!NOTE]: a definition-ish line")


def test_math_is_its_tex_as_code() -> None:
    html = render_markdown(
        "Inline $E = mc^2$ and $$x$$.\n\n$$\n\\frac{a}{b} < c\n$$\n\n"
        "```math\n\\sqrt{2}\n```"
    )
    assert html == (
        "<p>Inline <code>E = mc^2</code> and <code>x</code>.</p>\n"
        "<pre><code>\\frac{a}{b} &lt; c</code></pre>\n"
        '<pre><code class="language-math">\\sqrt{2}\n</code></pre>\n'
    )


@pytest.mark.parametrize(
    "markdown",
    [
        "It costs $5 and $10.",
        "From $5-$10, about $20,000.",
        "- Coffee: $3\n- Tea: $2.50 to $4",
        "| Item | Price |\n|---|---|\n| Book | $12 |\n| Pen | $1.50 |",
        "Escaped: \\$x\\$.",
        "Code: `$x$` and\n\n```\n$y$\n```",
        "$10, or `$x$`",
    ],
)
def test_a_price_is_never_math(markdown: str) -> None:
    # Every dollar is still there: a formula would have lost two.
    assert render_markdown(markdown).count("$") == markdown.count("$")


def test_the_same_dollars_are_math_on_both_sides() -> None:
    # A formula a paragraph opens with, as the client reads one.
    from notes.shared.formulas import read_inline_math

    cases = {
        "$x$": "x",
        "$2x$": "2x",
        "$a \\$ b$": "a \\$ b",
        "$$\\sum_i i$$": "\\sum_i i",
        "$5 and $10": None,
        "$5-$10": None,
        "$ x$": None,
        "$x $": None,
        "$HOME and $PATH": None,
        "$10, `$x$`": None,
        "$": None,
        "$$": None,
    }
    for src, tex in cases.items():
        found = read_inline_math(src)
        assert (found.tex if found else None) == tex, src
