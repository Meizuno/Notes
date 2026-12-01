"""What an upload may be, read from its bytes, and how a note names a file."""

import hashlib

import pytest

from notes.files.exceptions import FileTooLarge, UnsupportedImage
from notes.files.models import (
    MAX_FILE_BYTES,
    alt_text,
    dimensions,
    file_url,
    image_from,
    image_markdown,
    is_file_id,
    referenced_files,
    sniff,
)
from tests.files import images

FILE_ID = "0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c"


class TestTheBytesSayWhatItIs:
    @pytest.mark.parametrize(
        ("data", "mime", "size"),
        [
            (images.png(3, 2), "image/png", (3, 2)),
            (images.jpeg(640, 480), "image/jpeg", (640, 480)),
            (images.gif(16, 9), "image/gif", (16, 9)),
            (images.webp_lossy(320, 200), "image/webp", (320, 200)),
            (images.webp_lossless(17, 5), "image/webp", (17, 5)),
            (images.webp_extended(4000, 3000), "image/webp", (4000, 3000)),
            (images.avif(1920, 1080), "image/avif", (1920, 1080)),
        ],
    )
    def test_each_accepted_type_with_its_size(self, data, mime, size):
        image = image_from(data)
        assert (image.mime, image.width, image.height) == (mime, *size)
        assert image.size == len(data)
        assert image.sha256 == hashlib.sha256(data).hexdigest()

    @pytest.mark.parametrize(
        "data",
        [
            images.SVG,
            b"<?xml version='1.0'?>" + images.SVG,
            b"<html><script>alert(1)</script></html>",
            b"BM" + b"\x00" * 40,  # a BMP: a picture, not one of these
            b"%PDF-1.7",
            b"",
            b"\x89PNG",  # cut short of its signature
        ],
    )
    def test_anything_else_is_refused_whatever_it_is_called(self, data):
        assert sniff(data) is None
        with pytest.raises(UnsupportedImage):
            image_from(data)

    def test_a_header_too_short_to_read_leaves_the_size_unknown(self):
        image = image_from(b"\xff\xd8\xff\xe0")
        assert (image.mime, image.width, image.height) == ("image/jpeg", None, None)
        assert dimensions(b"GIF89a", "image/gif") is None

    def test_at_most_ten_megabytes(self):
        at_limit = images.png() + b"\x00" * (MAX_FILE_BYTES - len(images.png()))
        assert image_from(at_limit).size == MAX_FILE_BYTES
        with pytest.raises(FileTooLarge):
            image_from(at_limit + b"\x00")


class TestHowANoteNamesAFile:
    def test_a_root_absolute_path_that_carries_no_base(self):
        assert file_url(FILE_ID) == f"/api/files/{FILE_ID}"
        assert image_markdown("shot", file_url(FILE_ID)) == (
            f"![shot](/api/files/{FILE_ID})"
        )

    def test_an_id_is_a_uuid(self):
        assert is_file_id(FILE_ID)
        assert is_file_id(FILE_ID.upper())
        for raw in ("", "x", f"{FILE_ID}x", FILE_ID[:-1], "../etc/passwd"):
            assert not is_file_id(raw)

    def test_every_file_a_text_names_in_any_form(self):
        upper = FILE_ID.upper()
        other = "11111111-2222-3333-4444-555555555555"
        content = (
            f"![a](/api/files/{FILE_ID})\n"
            f'<img src="https://notes.example.com/api/files/{upper}">\n'
            f"`/api/files/{other}` in code counts too\n"
            f"/api/files/not-a-uuid and /files/{FILE_ID} do not"
        )
        assert referenced_files(content) == {FILE_ID, other}

    @pytest.mark.parametrize(
        ("name", "alt"),
        [
            ("image.png", "image"),
            ("Shot 2026-11-30 at 10.00.00.png", "Shot 2026-11-30 at 10.00.00"),
            ("C:\\Users\\me\\photo.JPEG", "photo"),
            ("dir/a [draft].webp", "a \\[draft\\]"),
            ("two\nlines.gif", "two lines"),
            ("", "image"),
            (".png", "image"),
            ("x" * 300 + ".png", "x" * 100),
        ],
    )
    def test_the_alt_text_is_the_name_without_its_extension(self, name, alt):
        assert alt_text(name) == alt
