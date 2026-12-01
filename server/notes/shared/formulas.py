"""Math in a note, read as the client reads it.

The client draws TeX between dollars with KaTeX (``client/src/lib/math-spec.ts``
reads it, ``lib/math.ts`` draws it), by pandoc's rules, so that a price is
never a formula:

- ``$…$`` is inline: the opening ``$`` is not followed by white space, and
  the closing one — the first ``$`` after it — is not preceded by white
  space nor followed by a digit. "It costs $5 and $10" stays text.
- ``$$…$$`` is display math, on lines of its own or inside a paragraph.
- ``\\$`` is a dollar; a backtick between two dollars means they are not
  math, so a code span is never part of a formula.

A crawler gets the TeX as code (``shared/api/seo.py``). Both sides read by the
same rules — change them together.
"""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class InlineMath:
    """A formula a paragraph's text opens with."""

    #: As written, dollars included: how much of the text it takes.
    raw: str
    tex: str
    display: bool


def read_inline_math(src: str) -> InlineMath | None:
    """The formula ``src`` opens with, or None for a dollar that is just a
    dollar."""
    if not src.startswith("$"):
        return None
    if src.startswith("$$"):
        i = 2
        while i < len(src):
            if src[i] == "\\":
                i += 2
                continue
            if src[i] == "`":
                return None
            if src.startswith("$$", i):
                tex = src[2:i]
                return InlineMath(src[: i + 2], tex, True) if tex.strip() else None
            i += 1
        return None
    if len(src) < 2 or src[1].isspace():
        return None
    i = 1
    while i < len(src):
        char = src[i]
        if char == "\\":
            i += 2
            continue
        if char == "`":
            return None
        if char == "$":
            # JavaScript's \d: an ASCII digit only.
            after = src[i + 1 : i + 2]
            if src[i - 1].isspace() or (after.isascii() and after.isdigit()):
                return None
            return InlineMath(src[: i + 1], src[1:i], False)
        i += 1
    return None
