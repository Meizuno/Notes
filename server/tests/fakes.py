"""In-memory stand-ins for the ports, so use-case tests do no I/O.

Each implements the same Protocol the SQL adapter does (tests/contracts holds
them to it). Where the SQL carries a rule of its own — the visibility scope,
the folder boundary, the slug index counting deleted rows — the fake carries
it too, or a use-case test would pass against behaviour production does not
have.
"""

import re
import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

from notes.auth.models import Account, RefreshToken, TokenPair
from notes.files.models import Image, StoredFile, referenced_files
from notes.token.models import ApiToken, TokenOwner
from notes.vault.exceptions import LanguageTaken, SlugTaken
from notes.vault.links import first_context, in_title_order
from notes.vault.models import (
    REVISION_CHARACTERS_KEPT,
    REVISIONS_ALWAYS_KEPT,
    REVISIONS_KEPT,
    Backlink,
    Criteria,
    FileReach,
    Note,
    NoteChanges,
    NoteDraft,
    NoteListItem,
    NotePage,
    NoteSummary,
    Revision,
    RevisionSummary,
    Term,
    TranslationDraft,
    Visibility,
    parse_search,
    search_filters,
    unfolded,
)

_UUID = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I
)


class FakeClock:
    def __init__(self, now: datetime | None = None) -> None:
        self._now = now or datetime(2026, 1, 1, 12, 0, tzinfo=UTC)

    def now(self) -> datetime:
        return self._now

    def advance(self, delta: timedelta) -> None:
        self._now += delta


class FakeRandomTokens:
    def __init__(self) -> None:
        self._issued = 0

    def token(self) -> str:
        self._issued += 1
        return f"random-{self._issued}"


class FakeLogger:
    def __init__(self) -> None:
        self.events: list[tuple[str, dict[str, object]]] = []

    def _record(self, event: str, **fields: object) -> None:
        self.events.append((event, fields))

    def debug(self, event: str, **fields: Any) -> None:
        self._record(event, **fields)

    def info(self, event: str, **fields: Any) -> None:
        self._record(event, **fields)

    def warning(self, event: str, **fields: Any) -> None:
        self._record(event, **fields)

    def error(self, event: str, **fields: Any) -> None:
        self._record(event, **fields)

    def exception(self, event: str, **fields: Any) -> None:
        self._record(event, **fields)


# ── vault ────────────────────────────────────────────────────────────────────


class StoredNote:
    """A row: the note plus what no reader is shown."""

    def __init__(self, note: Note, owner: str, *, deleted: bool = False) -> None:
        self.note = note
        self.owner = owner
        self.deleted = deleted
        # The note's versions in other languages, by language.
        self.translations: dict[str, Note] = {}

    def languages(self) -> tuple[str, ...]:
        return (self.note.original_language, *sorted(self.translations))

    def version(self, language: str | None) -> Note:
        """The note as a reader of `language` is shown it, as the SQL does."""
        own = replace(self.note, languages=self.languages())
        if language is None or language not in self.translations:
            return own
        version = self.translations[language]
        return replace(
            own,
            title=version.title,
            description=version.description,
            content=version.content,
            updated_at=version.updated_at,
            language=language,
        )

    def versions(self) -> list[Note]:
        return [self.note, *self.translations.values()]


def _has_text(note: Note, text: str) -> bool:
    needle = text.lower()
    return needle in note.title.lower() or needle in note.content.lower()


def _has_word(note: Note, term: Term) -> bool:
    words = re.findall(r"[^\W_]+", f"{note.title} {note.content}".lower())
    parts = re.findall(r"[^\W_]+", term.text.lower())
    begun = all(any(word.startswith(part) for word in words) for part in parts)
    return begun and (not term.exact or _has_text(note, term.text))


def _title_rank(note: Note, terms: tuple[Term, ...]) -> int:
    held = [term.text.lower() in note.title.lower() for term in terms]
    return (2 if held and all(held) else 0) + (1 if any(held) else 0)


class FakeNoteRepository:
    def __init__(self, clock: FakeClock | None = None) -> None:
        self.rows: list[StoredNote] = []
        self._clock = clock or FakeClock()
        # What the last calls were asked, for tests that assert the scope.
        self.updates: list[tuple[str, str, NoteChanges]] = []
        self.deletes: list[tuple[str, str]] = []
        self.searches: list[tuple[str | None, Criteria]] = []
        # A slug a concurrent create takes just before ours, once.
        self.race_for: set[str] = set()
        # Raised by update, to prove the use case does not swallow it.
        self.fail_update_with: Exception | None = None
        # The history: every kept state, oldest first, and the names the
        # users table would give their authors.
        self.history: list[Revision] = []
        self.names: dict[str, str] = {}
        self._revision_ids = 0

    # The rule, again — the same one vault/repositories.py writes in SQL.
    @staticmethod
    def _visible(row: StoredNote, viewer: str | None, *, by_link: bool = False) -> bool:
        if row.deleted:
            return False
        note = row.note
        if by_link and note.is_shared:
            return True
        if viewer is None:
            return note.visibility is Visibility.PUBLIC
        return note.visibility is not Visibility.PRIVATE or row.owner == viewer

    @staticmethod
    def _matches(row: StoredNote, key: str) -> bool:
        return row.note.slug == key or (bool(_UUID.match(key)) and row.note.id == key)

    @staticmethod
    def _in_folder(note: Note, folder: str) -> bool:
        folder = folder.rstrip("/") or folder
        return note.folder == folder or (note.folder or "").startswith(folder + "/")

    def add(
        self,
        *,
        slug: str,
        owner: str = "seed-user",
        title: str | None = None,
        folder: str | None = None,
        content: str = "",
        visibility: Visibility = Visibility.PROTECTED,
        is_shared: bool = False,
        deleted: bool = False,
    ) -> Note:
        self._clock.advance(timedelta(seconds=1))
        now = self._clock.now()
        note = Note(
            id=str(uuid.uuid4()),
            slug=slug,
            title=title or slug,
            folder=folder,
            description=None,
            content=content,
            visibility=visibility,
            is_shared=is_shared,
            created_at=now,
            updated_at=now,
        )
        self.rows.append(StoredNote(note, owner, deleted=deleted))
        return note

    async def search(self, viewer: str | None, criteria: Criteria) -> NotePage:
        self.searches.append((viewer, criteria))
        rows = [r for r in self.rows if self._visible(r, viewer)]
        if criteria.folder:
            rows = [r for r in rows if self._in_folder(r.note, criteria.folder)]
        asked_tags, asked_status = search_filters(criteria.search)
        wanted = {*criteria.tags, *asked_tags}
        rows = [r for r in rows if wanted <= set(r.note.tags)]
        status = criteria.status or asked_status
        if status:
            rows = [r for r in rows if r.note.status == status]
        terms = parse_search(criteria.search)
        if terms:
            # The SQL's rule: any one version with the words, each as the start
            # of a word (and an exact term as written too); failing that, any
            # one version with every term anywhere.
            words = [
                r
                for r in rows
                if any(all(_has_word(v, t) for t in terms) for v in r.versions())
            ]
            rows = words or [
                r
                for r in rows
                if any(all(_has_text(v, t.text) for t in terms) for v in r.versions())
            ]
        found = [r.version(criteria.language) for r in rows]
        found.sort(key=lambda n: n.updated_at, reverse=True)
        found.sort(key=lambda n: _title_rank(n, terms), reverse=True)
        window = found[criteria.offset :]
        if criteria.limit is not None:
            window = window[: criteria.limit]
        items = [
            NoteListItem(
                id=n.id,
                slug=n.slug,
                title=n.title,
                folder=n.folder,
                content=n.content,
                visibility=n.visibility,
                updated_at=n.updated_at,
                languages=n.languages,
                tags=n.tags,
                status=n.status,
            )
            for n in window
        ]
        return NotePage(items=items, total=len(found))

    async def outline(
        self, viewer: str | None, language: str | None = None
    ) -> list[NoteSummary]:
        notes = sorted(
            (r.version(language) for r in self.rows if self._visible(r, viewer)),
            key=lambda n: n.created_at,
        )
        return [
            NoteSummary(
                id=n.id,
                slug=n.slug,
                title=n.title,
                folder=n.folder,
                created_at=n.created_at,
                updated_at=n.updated_at,
            )
            for n in notes
        ]

    async def find(
        self,
        viewer: str | None,
        key: str,
        *,
        by_link: bool = False,
        language: str | None = None,
    ) -> Note | None:
        for row in self.rows:
            if self._matches(row, key) and self._visible(row, viewer, by_link=by_link):
                return row.version(language)
        return None

    async def backlinks(
        self,
        viewer: str | None,
        key: str,
        *,
        by_link: bool = False,
        language: str | None = None,
    ) -> list[Backlink] | None:
        target = next(
            (
                row
                for row in self.rows
                if self._matches(row, key)
                and self._visible(row, viewer, by_link=by_link)
            ),
            None,
        )
        if target is None:
            return None
        found: list[Backlink] = []
        for row in self.rows:
            if row is target or not self._visible(row, viewer):
                continue
            # The SQL's order: the version the reader is shown, then the
            # note as written, then the rest.
            versions = sorted(
                row.versions(),
                key=lambda v: (v.language != language, v is not row.note),
            )
            context = first_context(
                (v.content for v in versions), target.note.slug, target.note.id
            )
            if context is not None:
                shown = row.version(language)
                found.append(
                    Backlink(
                        id=shown.id,
                        slug=shown.slug,
                        title=shown.title,
                        folder=shown.folder,
                        context=context.text,
                        link=(context.start, context.end),
                    )
                )
        return in_title_order(found)

    async def slug_taken(self, slug: str) -> bool:
        # Every row, deleted ones too: the unique index does not care.
        return any(row.note.slug == slug for row in self.rows)

    async def create(self, owner: str, slug: str, draft: NoteDraft) -> Note:
        if slug in self.race_for:
            self.race_for.discard(slug)
            self.add(slug=slug, owner="somebody-else")
            raise SlugTaken(f"slug {slug} was taken")
        if await self.slug_taken(slug):
            raise SlugTaken(f"slug {slug} was taken")
        self._clock.advance(timedelta(seconds=1))
        now = self._clock.now()
        note = Note(
            id=str(uuid.uuid4()),
            slug=slug,
            title=draft.title,
            folder=draft.folder,
            description=draft.description,
            content=draft.content,
            visibility=draft.visibility,
            is_shared=draft.is_shared,
            created_at=now,
            updated_at=now,
            language=draft.language,
            original_language=draft.language,
            languages=(draft.language,),
            tags=draft.tags,
            status=draft.status,
        )
        self.rows.append(StoredNote(note, owner))
        return note

    async def update(
        self, viewer: str, key: str, changes: NoteChanges, *, token: str | None = None
    ) -> Note | None:
        self.updates.append((viewer, key, changes))
        if self.fail_update_with is not None:
            raise self.fail_update_with
        for row in self.rows:
            if self._matches(row, key) and self._visible(row, viewer):
                fields: dict[str, Any] = dict(changes.written())
                if "tags" in fields:
                    fields["tags"] = tuple(fields["tags"])
                if "language" in fields:
                    if fields["language"] in row.translations:
                        raise LanguageTaken("has a version in that language")
                    fields["original_language"] = fields["language"]
                prior = row.note
                self._clock.advance(timedelta(seconds=1))
                row.note = replace(row.note, **fields, updated_at=self._clock.now())
                if _state(prior, original=True) != _state(row.note, original=True):
                    self._keep(prior, viewer, token, original=True)
                return row.version(None)
        return None

    async def save_translation(
        self,
        viewer: str,
        key: str,
        draft: TranslationDraft,
        *,
        token: str | None = None,
    ) -> Note | None:
        for row in self.rows:
            if self._matches(row, key) and self._visible(row, viewer):
                if draft.language == row.note.original_language:
                    raise LanguageTaken(f"The note is written in {draft.language}")
                prior = row.translations.get(draft.language)
                self._clock.advance(timedelta(seconds=1))
                row.translations[draft.language] = replace(
                    row.note,
                    title=draft.title,
                    description=draft.description,
                    content=draft.content,
                    updated_at=self._clock.now(),
                    language=draft.language,
                )
                written = row.translations[draft.language]
                if prior is not None and _state(prior, original=False) != _state(
                    written, original=False
                ):
                    self._keep(prior, viewer, token, original=False)
                return row.version(draft.language)
        return None

    def _keep(
        self, state: Note, viewer: str, token: str | None, *, original: bool
    ) -> None:
        """The state a write replaced, kept as the SQL keeps it, and the
        version's history cut to what retention allows."""
        self._revision_ids += 1
        self.history.append(
            Revision(
                id=self._revision_ids,
                note_id=state.id,
                language=state.language,
                original=original,
                created_at=self._clock.now(),
                author_id=viewer,
                author=self.names.get(viewer),
                token=token,
                title=state.title,
                size=len(state.content),
                description=state.description,
                content=state.content,
                folder=state.folder if original else None,
                tags=state.tags if original else None,
                status=state.status if original else None,
                visibility=state.visibility if original else None,
                is_shared=state.is_shared if original else None,
            )
        )
        newest = [
            r
            for r in reversed(self.history)
            if r.note_id == state.id
            and r.original == original
            and (original or r.language == state.language)
        ]
        characters = 0
        for n, revision in enumerate(newest, 1):
            characters += revision.size
            if n > REVISIONS_KEPT or (
                n > REVISIONS_ALWAYS_KEPT and characters > REVISION_CHARACTERS_KEPT
            ):
                self.history.remove(revision)

    async def revisions(
        self, viewer: str, key: str, language: str | None = None
    ) -> list[RevisionSummary] | None:
        note = await self.find(viewer, key)
        if note is None:
            return None
        original = language is None or language == note.original_language
        return [
            r
            for r in reversed(self.history)
            if r.note_id == note.id
            and r.original == original
            and (original or r.language == language)
        ]

    async def revision(
        self, viewer: str, key: str, revision_id: int
    ) -> Revision | None:
        note = await self.find(viewer, key)
        if note is None:
            return None
        return next(
            (r for r in self.history if r.id == revision_id and r.note_id == note.id),
            None,
        )

    async def tag_counts(self, viewer: str | None) -> list[tuple[str, int]]:
        counts: dict[str, int] = {}
        for row in self.rows:
            if self._visible(row, viewer):
                for tag in row.note.tags:
                    counts[tag] = counts.get(tag, 0) + 1
        return sorted(counts.items(), key=lambda item: (-item[1], item[0]))

    async def related(
        self, viewer: str | None, key: str, language: str | None = None, limit: int = 5
    ) -> list[NoteSummary] | None:
        note = await self.find(viewer, key, by_link=True)
        if note is None:
            return None
        mine = set(note.tags)
        found = [
            r.version(language)
            for r in self.rows
            if self._visible(r, viewer)
            and r.note.id != note.id
            and mine & set(r.note.tags)
        ]
        found.sort(key=lambda n: n.updated_at, reverse=True)
        found.sort(key=lambda n: len(mine & set(n.tags)), reverse=True)
        return [
            NoteSummary(
                id=n.id,
                slug=n.slug,
                title=n.title,
                folder=n.folder,
                created_at=n.created_at,
                updated_at=n.updated_at,
            )
            for n in found[:limit]
        ]

    async def delete_translation(
        self, viewer: str, key: str, language: str, *, token: str | None = None
    ) -> bool:
        for row in self.rows:
            if self._matches(row, key) and self._visible(row, viewer):
                gone = row.translations.pop(language, None)
                if gone is not None:
                    self._keep(gone, viewer, token, original=False)
                return gone is not None
        return False

    async def soft_delete(self, viewer: str, key: str) -> bool:
        self.deletes.append((viewer, key))
        for row in self.rows:
            if self._matches(row, key) and self._visible(row, viewer):
                row.deleted = True
                return True
        return False

    async def file_reach(self, viewer: str | None, file_id: str) -> FileReach:
        using = [
            row
            for row in self.rows
            if any(
                file_id.lower() in referenced_files(version.content)
                for version in row.versions()
            )
        ]
        return FileReach(
            viewer=any(self._visible(row, viewer, by_link=True) for row in using),
            anyone=any(self._visible(row, None) for row in using),
        )

    async def every_version(self, viewer: str, folder: str = "") -> list[Note]:
        rows = [
            row
            for row in self.rows
            if self._visible(row, viewer)
            and (not folder or self._in_folder(row.note, folder))
        ]
        # Root notes first, as NULLS FIRST puts them.
        rows.sort(
            key=lambda row: (
                row.note.folder is not None,
                row.note.folder or "",
                row.note.slug,
            )
        )
        found: list[Note] = []
        for row in rows:
            found.append(row.version(None))
            found.extend(row.version(lang) for lang in sorted(row.translations))
        return found


# ── files ────────────────────────────────────────────────────────────────────


class StoredUpload:
    """A row of `files`: what is known, the bytes, and the upload time the
    sweep's grace counts from."""

    def __init__(self, file: StoredFile, data: bytes, uploaded_at: datetime) -> None:
        self.file = file
        self.data = data
        self.uploaded_at = uploaded_at


class FakeFileRepository:
    """The files, and the sweep's rule: an upload older than its grace that
    no live note or version of one uses goes — read from the notes fake, as
    the SQL reads it from the notes table."""

    def __init__(
        self, notes: FakeNoteRepository | None = None, clock: FakeClock | None = None
    ) -> None:
        self.notes = notes or FakeNoteRepository()
        self._clock = clock or FakeClock()
        self.rows: dict[str, StoredUpload] = {}
        # What each sweep was asked, in order, beside the saves.
        self.calls: list[str] = []

    async def save(self, owner: str, image: Image) -> StoredFile:
        self.calls.append("save")
        now = self._clock.now()
        for row in self.rows.values():
            if row.file.user_id == owner and row.file.sha256 == image.sha256:
                row.uploaded_at = now
                return row.file
        file = StoredFile(
            id=str(uuid.uuid4()),
            user_id=owner,
            mime=image.mime,
            size=image.size,
            width=image.width,
            height=image.height,
            sha256=image.sha256,
            created_at=now,
        )
        self.rows[file.id] = StoredUpload(file, image.data, now)
        return file

    async def find(self, file_id: str) -> StoredFile | None:
        row = self.rows.get(file_id.lower())
        return row.file if row else None

    async def data(self, file_id: str) -> bytes | None:
        row = self.rows.get(file_id.lower())
        return row.data if row else None

    async def sweep(self, grace: timedelta, owner: str | None = None) -> int:
        self.calls.append(f"sweep:{owner}")
        used: set[str] = set()
        for stored in self.notes.rows:
            if not stored.deleted:
                for version in stored.versions():
                    used |= referenced_files(version.content)
        # And what a live note's history names: a restore brings it back.
        live = {stored.note.id for stored in self.notes.rows if not stored.deleted}
        for revision in self.notes.history:
            if revision.note_id in live:
                used |= referenced_files(revision.content)
        cutoff = self._clock.now() - grace
        gone = [
            file_id
            for file_id, row in self.rows.items()
            if row.uploaded_at < cutoff
            and (owner is None or row.file.user_id == owner)
            and file_id not in used
        ]
        for file_id in gone:
            del self.rows[file_id]
        return len(gone)


def _state(note: Note, *, original: bool) -> tuple[object, ...]:
    """What a revision holds of a version, as the SQL compares it: a write
    that leaves all of it as it was keeps nothing."""
    text = (note.title, note.description, unfolded(note.content))
    if not original:
        return text
    return (
        *text,
        note.folder,
        note.tags,
        note.status,
        note.visibility,
        note.is_shared,
        note.original_language,
    )


# ── auth ─────────────────────────────────────────────────────────────────────


class FakeAccountRepository:
    def __init__(self) -> None:
        self.accounts: dict[str, Account] = {}

    def add(self, user_id: str, email: str, name: str | None = None) -> Account:
        account = Account(id=user_id, email=email, name=name)
        self.accounts[user_id] = account
        return account

    async def find_by_id(self, user_id: str) -> Account | None:
        return self.accounts.get(user_id)

    async def find_by_email(self, email: str) -> Account | None:
        return next((a for a in self.accounts.values() if a.email == email), None)

    async def create(
        self, email: str, name: str | None, picture: str | None
    ) -> Account:
        account = Account(id=str(uuid.uuid4()), email=email, name=name, picture=picture)
        self.accounts[account.id] = account
        return account

    async def update_profile(
        self, user_id: str, name: str | None, picture: str | None
    ) -> Account | None:
        account = self.accounts.get(user_id)
        if account is None:
            return None
        account.name = name if name is not None else account.name
        account.picture = picture if picture is not None else account.picture
        return account


class FakeRefreshTokenRepository:
    def __init__(self, clock: FakeClock | None = None) -> None:
        self.tokens: list[RefreshToken] = []
        self._next = 0
        self._clock = clock or FakeClock()

    async def create(self, token: RefreshToken) -> RefreshToken:
        self._next += 1
        token.id = self._next
        token.family = token.family or f"family-{self._next}"
        self.tokens.append(token)
        return token

    async def find_by_hash(self, token_hash: str) -> RefreshToken | None:
        return next((t for t in self.tokens if t.token_hash == token_hash), None)

    async def mark_used(self, token_id: int) -> bool:
        now = self._clock.now()
        for token in self.tokens:
            if (
                token.id == token_id
                and token.used_at is None
                and token.revoked_at is None
                and token.expires_at > now
            ):
                token.used_at = now
                return True
        return False

    async def revoke_family(self, family: str) -> None:
        for token in self.tokens:
            if token.family == family and token.revoked_at is None:
                token.revoked_at = self._clock.now()


class FakeSessionIssuer:
    def __init__(self) -> None:
        self.issued: list[tuple[str, str, str]] = []

    async def issue(
        self, user_id: str, *, family: str = "", user_agent: str = ""
    ) -> TokenPair:
        self.issued.append((user_id, family, user_agent))
        n = len(self.issued)
        return TokenPair(access_token=f"access-{n}", refresh_token=f"refresh-{n}")


# ── token ────────────────────────────────────────────────────────────────────


class FakeTokenRepository:
    def __init__(self, clock: FakeClock | None = None) -> None:
        self.tokens: list[tuple[ApiToken, str]] = []
        self.emails: dict[str, str] = {}
        self._clock = clock or FakeClock()

    async def create(
        self,
        user_id: str,
        name: str,
        token_hash: str,
        expires_at: datetime | None,
    ) -> ApiToken:
        token = ApiToken(
            id=len(self.tokens) + 1,
            user_id=user_id,
            name=name,
            created_at=self._clock.now(),
            expires_at=expires_at,
        )
        self.tokens.append((token, token_hash))
        return token

    async def list_for_user(self, user_id: str) -> list[ApiToken]:
        live = [
            t for t, _ in self.tokens if t.user_id == user_id and t.revoked_at is None
        ]
        return sorted(live, key=lambda t: t.id, reverse=True)

    async def revoke(self, user_id: str, token_id: int) -> bool:
        for token, _ in self.tokens:
            if (
                token.id == token_id
                and token.user_id == user_id
                and not token.revoked_at
            ):
                token.revoked_at = self._clock.now()
                return True
        return False

    async def resolve(self, token_hash: str) -> TokenOwner | None:
        now = self._clock.now()
        for token, stored in self.tokens:
            if stored != token_hash or token.revoked_at is not None:
                continue
            if token.expires_at is not None and token.expires_at <= now:
                continue
            token.last_used_at = now
            return TokenOwner(
                user_id=token.user_id,
                email=self.emails.get(token.user_id, ""),
                name=token.name,
            )
        return None
