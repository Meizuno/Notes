"""A callout's marker read by the client's rules (client/src/lib/callouts.ts):
a quote is a callout in both places or in neither."""

import re
from pathlib import Path

import pytest

from notes.shared.callouts import CALLOUT_TYPES, read_callout


def test_the_types_drawn_are_the_clients() -> None:
    client = Path(__file__).resolve().parents[3] / "client/src/lib/callouts.ts"
    if not client.exists():
        pytest.skip("the client is not beside the server")
    found = re.search(
        r"export const CALLOUT_TYPES = \[(.*?)\] as const;", client.read_text()
    )
    assert found is not None
    assert tuple(re.findall(r'"([^"]+)"', found[1])) == CALLOUT_TYPES


@pytest.mark.parametrize(
    ("text", "name", "title", "label"),
    [
        ("[!NOTE]\nBody", "note", "", "Note"),
        ("[!tip] A title of its own\nBody", "tip", "A title of its own", "Tip"),
        ("[!Warning]-  Folded  \nBody", "warning", "Folded", "Warning"),
        ("[!caution]+", "caution", "", "Caution"),
        ("[!to-do] Later", "to-do", "Later", "To do"),
    ],
)
def test_a_marker_gives_the_type_and_the_title(text, name, title, label) -> None:
    callout = read_callout(text)
    assert callout is not None
    assert (callout.name, callout.title, callout.label) == (name, title, label)
    assert text[callout.length :] in ("Body", "")


@pytest.mark.parametrize(
    "text",
    ["Just a quote.", "Not [!NOTE] at the start.", "[!NOTE]: no", "[!] empty", "[!1x]"],
)
def test_anything_else_is_a_plain_quote(text) -> None:
    assert read_callout(text) is None
