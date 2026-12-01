"""The pre-render's markdown, without a server: what a crawler is given for a
note's content. The page around it is tested end to end in test_spa.py."""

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
