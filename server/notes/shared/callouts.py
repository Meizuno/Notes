"""A callout in a note, read as the client reads it.

A quote whose first line opens with ``[!TYPE]`` is drawn by the client as a
box of its own (``client/src/lib/callouts.ts``): GitHub's alerts, and
Obsidian's title and fold after the marker::

    > [!NOTE]                   > [!tip]- A title of its own
    > Worth knowing.            > Folded until opened.

The type is read in any case; one the client does not know is drawn as a
NOTE under its own name. A crawler gets the quote with the type as a bold
label (``shared/api/seo.py``); a search excerpt leaves the marker out
(``vault/models.py``). The types are the client's, and a test holds the two
lists together.
"""

import re
from dataclasses import dataclass
from typing import Final

CALLOUT_TYPES: Final = ("note", "tip", "important", "warning", "caution")

#: The marker and its fold sign, as they open a line inside a quote — a
#: pattern, for the rules that strip it to build one with.
CALLOUT_MARKER: Final = r"\[![A-Za-z][\w-]*\][+-]?(?=\s|$)"

# The first line of a quote's text: the marker, then the title, if any.
_FIRST_LINE: Final = re.compile(
    r"\[!([A-Za-z][\w-]*)\]([+-]?)(?:[ \t]+([^\n]*))?[ \t]*(?:\n|$)", re.ASCII
)


@dataclass(frozen=True, slots=True)
class Callout:
    """What the first line of a callout says."""

    #: The type as written, in lower case.
    name: str
    #: Its own title; empty when the type's name stands in for one.
    title: str
    #: How many characters of the text the marker line takes.
    length: int

    @property
    def label(self) -> str:
        """The type as a reader sees it: "Note", "To do"."""
        return re.sub(r"[-_]+", " ", self.name).capitalize()


def read_callout(text: str) -> Callout | None:
    """The callout a quote's text opens with, or None for a plain quote."""
    found = _FIRST_LINE.match(text)
    if found is None:
        return None
    return Callout(found[1].lower(), (found[3] or "").strip(), found.end())
