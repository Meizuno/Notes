<script setup lang="ts">
import { useToast } from "@nuxt/ui/composables";
import { computed, defineAsyncComponent, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import NoteBacklinks from "../components/NoteBacklinks.vue";
import NoteContent from "../components/NoteContent.vue";
import NoteExportMenu from "../components/NoteExportMenu.vue";
import NoteForm from "../components/NoteForm.vue";
import NoteGraph from "../components/NoteGraph.vue";
import NoteToc from "../components/NoteToc.vue";
import NoteTocMenu from "../components/NoteTocMenu.vue";
import { useAuth } from "../composables/useAuth";
import { useBacklinks } from "../composables/useBacklinks";
import { useNoteEditor } from "../composables/useNoteEditor";
import { useSearch } from "../composables/useSearch";
import { useSidebar } from "../composables/useSidebar";
import { useToc } from "../composables/useToc";
import { useVault } from "../composables/useVault";
import { api } from "../lib/api";
import { withBase } from "../lib/base";
import { setHead, siteOrigin } from "../lib/head";
import { currentLocale, formatInstant, isLocale, LOCALE_FLAGS, LOCALE_NAMES, t } from "../lib/i18n";
import type { Language, Note, NoteStatus, TreeNote } from "../lib/types";

const route = useRoute();
const router = useRouter();
// The page is keyed on its path (App.vue), so a different note is a fresh
// instance and the key can be read once.
const id = String(route.params.id);
const { loggedIn } = useAuth();

// Fetched once: drives the head AND the rendered body (NoteContent parses
// `content`). A 404 (private / not visible / missing) leaves noteMeta null →
// the not-found message.
const noteMeta = ref<Note | null>(null);
const loaded = ref(false);
const siteUrl = siteOrigin();

function applyHead(note: Note | null) {
  if (!note) {
    setHead({ title: "Notes" });
    return;
  }
  const isPublic = note.visibility === "PUBLIC";
  // Canonical always uses the friendly slug, even when reached via the UUID
  // URL, so the two URLs dedupe to one for search engines.
  // A translation is a page of its own (?lang=), as the server serves it.
  const own = note.language === note.original_language ? "" : `?lang=${note.language}`;
  const canonical = siteUrl ? `${siteUrl}/${note.slug}${own}` : undefined;
  setHead({
    title: note.title,
    description: note.description,
    ogTitle: note.title,
    ogDescription: note.description,
    ogType: "article",
    ogUrl: canonical,
    // PROTECTED / PRIVATE notes get noindex so they stay out of search even if
    // a bot somehow reaches the URL.
    robots: isPublic ? "index, follow" : "noindex, nofollow",
    canonical,
  });
}

// Which version: the one the address asks for (?lang=), else the server's
// pick — the interface's language when the note has a version in it, the
// note as written when not.
function asked(): Language | undefined {
  const lang = route.query.lang;
  return typeof lang === "string" && isLocale(lang) ? lang : undefined;
}

async function load(language = asked()) {
  try {
    noteMeta.value = await api.getNote(id, language);
  } catch {
    noteMeta.value = null;
  } finally {
    loaded.value = true;
    applyHead(noteMeta.value);
  }
}

// The notes that link to this one, under it. Asked for after the note: the
// page draws without them, and a note that is not there has none.
const { backlinks, loadBacklinks } = useBacklinks(id);
async function loadWithBacklinks(language?: Language) {
  await load(language);
  if (noteMeta.value) await loadBacklinks();
}
void loadWithBacklinks(asked());

/** Show another version, and say so in the address so it can be shared. */
function showVersion(language: Language) {
  void router.replace({ query: { ...route.query, lang: language } });
  void load(language);
}

// The interface's language changed: read the note in it, if it has a version,
// and the titles of the notes that link to it.
watch(currentLocale, () => {
  if (editing.value) return;
  const query = { ...route.query };
  delete query.lang;
  void router.replace({ query });
  void loadWithBacklinks(undefined);
});

// Not in the interface's language yet: said, and offered to whoever may edit.
const untranslated = computed(
  () => !!noteMeta.value && !noteMeta.value.languages.includes(currentLocale()),
);

// Edit-mode state + flows live in the composable; the page binds them.
const {
  editing,
  title,
  folder,
  description,
  content,
  visibility,
  isShared,
  language,
  tags,
  status,
  translating,
  versionExists,
  saving,
  loadingEdit,
  startEdit,
  saveEdit,
  deleteTranslation,
  deleteNote,
} = useNoteEditor(id);

// A tag is a way into the vault: its chip searches for the notes carrying
// it, in the sidebar — opened for it on a small screen.
const { searchTag } = useSearch();
const { open: sidebarOpen } = useSidebar();
function showTag(tag: string) {
  if (!window.matchMedia("(min-width: 64rem)").matches) sidebarOpen.value = true;
  searchTag(tag);
}

// A badge's tone, which the palette shows as a tinted chip or as its icon
// alone (main.css, .kb-badge).
const TONE = {
  primary: "var(--ui-primary)",
  success: "var(--ui-success)",
  warning: "var(--ui-warning)",
  neutral: "var(--ui-text-toned)",
} as const;

const STATUS_LOOK: Record<NoteStatus, { icon: string; color: "warning" | "success" | "neutral" }> = {
  draft: { icon: "i-lucide-pencil-line", color: "warning" },
  ready: { icon: "i-lucide-circle-check", color: "success" },
  archived: { icon: "i-lucide-archive", color: "neutral" },
};

// What else the vault holds on the same subjects: notes sharing a tag, the
// most in common first. Fetched for the note shown, again when its tags or
// the language change.
const related = ref<TreeNote[]>([]);
watch(
  () => (noteMeta.value ? [noteMeta.value.id, noteMeta.value.tags.join(","), noteMeta.value.language] : null),
  async (key) => {
    if (!key || !noteMeta.value?.tags.length) {
      related.value = [];
      return;
    }
    try {
      related.value = await api.getRelated(id);
    } catch {
      related.value = [];
    }
  },
);

async function onDeleteTranslation() {
  const note = await deleteTranslation();
  if (note) {
    noteMeta.value = note;
    applyHead(note);
  }
}

// saveEdit returns the saved note; adopt it so the view (content, updated_at →
// NoteContent remount, is_shared → copy-link) refreshes synchronously, no
// extra round-trip.
async function onSave() {
  const updated = await saveEdit();
  if (updated) {
    noteMeta.value = updated;
    applyHead(updated);
  }
}

// A note is shareable-by-link when it's PUBLIC or explicitly shared — only then
// does its URL work for others, so only then do we offer copy-link.
const shareable = computed(
  () => !!noteMeta.value && (noteMeta.value.is_shared || noteMeta.value.visibility === "PUBLIC"),
);

const toast = useToast();
async function copyLink() {
  const base = siteUrl || window.location.origin;
  try {
    await navigator.clipboard.writeText(`${base}${withBase(`/${noteMeta.value?.slug ?? id}`)}`);
    toast.add({ title: t("note.linkCopied"), icon: "i-lucide-check", color: "success" });
  } catch {
    toast.add({ title: t("note.copyFailed"), description: t("note.clipboardUnavailable"), color: "error" });
  }
}

// "On this page": the outline NoteContent says it drew, the entry being read,
// and the jump, which opens folded sections for this view only.
const body = ref<HTMLElement | null>(null);
const noteContent = ref<InstanceType<typeof NoteContent> | null>(null);
const {
  entries: tocEntries,
  shown: tocShown,
  current: tocCurrent,
  setOutline,
  go: goToHeading,
} = useToc({ root: body, reveal: (sections) => noteContent.value?.reveal(sections) ?? false });

// Reading is a column; the editor takes the width, for its preview. From xl
// up a long note's outline stands beside the column: below that, the main
// column (the sidebar takes 17.5rem of it) would squeeze the text under a
// comfortable measure, so the outline is a menu at the top of the note.
const layout = computed(() => {
  if (editing.value) return "";
  if (!tocShown.value || !noteMeta.value) return "mx-auto max-w-3xl";
  return "mx-auto max-w-3xl xl:grid xl:max-w-none xl:grid-cols-[minmax(0,1fr)_13rem] xl:items-start xl:gap-6";
});

const formattedDate = computed(() => (noteMeta.value ? formatInstant(noteMeta.value.updated_at) : ""));

// The note's history, for whoever may edit it: fetched — panel, diff and all
// — the first time it is opened, never before.
const NoteHistory = defineAsyncComponent(() => import("../components/NoteHistory.vue"));
const historyOpen = ref(false);
const historyAsked = ref(false);
function openHistory() {
  historyAsked.value = true;
  historyOpen.value = true;
}
const { refreshVault } = useVault();
// A restore answers with the note as it now reads: shown at once, and the
// sidebar told, as after a save — the title or the folder may be back.
async function onRestored(note: Note) {
  noteMeta.value = note;
  applyHead(note);
  await refreshVault();
}

// The folder path as a breadcrumb over the title.
const crumbs = computed(() => noteMeta.value?.folder?.split("/").filter(Boolean) ?? []);

// Who can read it, said under the title — the same three tiers the editor
// offers, in its words.
const VISIBILITY = {
  PRIVATE: { icon: "i-lucide-lock", color: "neutral" },
  PROTECTED: { icon: "i-lucide-users", color: "neutral" },
  PUBLIC: { icon: "i-lucide-globe", color: "primary" },
} as const;
const tier = computed(() => {
  if (!noteMeta.value) return null;
  const visibility = noteMeta.value.visibility;
  return { ...VISIBILITY[visibility], label: t(`visibility.${visibility}.label`) };
});
</script>

<template>
  <div :class="layout">
    <!-- Edit mode -->
    <NoteForm
      v-if="editing"
      v-model:title="title"
      v-model:folder="folder"
      v-model:description="description"
      v-model:content="content"
      v-model:visibility="visibility"
      v-model:shared="isShared"
      v-model:language="language"
      v-model:tags="tags"
      v-model:status="status"
      :translation="translating"
      :can-delete-translation="versionExists"
      :saving="saving"
      :submit-label="t('editor.save')"
      @submit="onSave"
      @cancel="editing = false"
      @delete-translation="onDeleteTranslation"
    />

    <!-- View mode -->
    <template v-else-if="loaded">
      <!-- Beside the note from xl up, level with the sidebar's card, and
           scrolling on its own when the outline is longer than the screen.
           First in the page's order though drawn second, so the keyboard
           reaches it before every fold toggle of a long note. A div: the nav
           inside is the landmark, and labelled. -->
      <div
        v-if="noteMeta && tocShown"
        class="hidden xl:sticky xl:top-[calc(var(--app-header)+1.5rem)] xl:col-start-2 xl:row-start-1 xl:flex xl:max-h-[calc(100dvh-var(--app-header)-3rem)] xl:flex-col"
      >
        <NoteToc :entries="tocEntries" :current="tocCurrent" class="surface p-2 pt-3.5" @go="goToHeading" />
      </div>

      <div v-if="!noteMeta" class="surface flex flex-col items-center gap-3 px-6 py-16 text-center">
        <UIcon name="i-lucide-file-question" class="size-10 text-dimmed" />
        <p class="text-lg font-extrabold text-highlighted">{{ t("note.notFound") }}</p>
        <p class="max-w-xs text-sm text-muted">{{ t("note.notFoundHint") }}</p>
        <UButton to="/" icon="i-lucide-arrow-left" :label="t('notFound.back')" color="neutral" variant="soft" class="mt-2" />
      </div>

      <article v-else class="xl:col-start-1 xl:row-start-1">
        <header class="mb-4 px-1 sm:mb-5">
          <nav
            v-if="crumbs.length"
            class="mb-1.5 flex flex-wrap items-center gap-1 text-sm font-bold text-muted"
            :aria-label="t('note.folder')"
          >
            <UIcon name="i-lucide-folder" class="size-4 text-dimmed" />
            <template v-for="(part, i) in crumbs" :key="i">
              <UIcon v-if="i" name="i-lucide-chevron-right" class="size-3.5 text-dimmed" />
              <span>{{ part }}</span>
            </template>
          </nav>

          <div class="flex items-start gap-3">
            <h1 class="min-w-0 flex-1 text-2xl leading-tight font-black tracking-tight text-highlighted sm:text-[2rem]">
              {{ noteMeta.title }}
            </h1>
            <div class="flex shrink-0 gap-1 pt-0.5">
              <UButton
                v-if="shareable"
                icon="i-lucide-link"
                variant="soft"
                color="neutral"
                :aria-label="t('note.copyLink')"
                @click="copyLink"
              />
              <NoteExportMenu :note="noteMeta" />
              <template v-if="loggedIn">
                <UButton
                  icon="i-lucide-pencil"
                  variant="soft"
                  color="neutral"
                  :aria-label="t('note.edit')"
                  :loading="loadingEdit"
                  @click="startEdit(noteMeta)"
                />
                <UButton
                  icon="i-lucide-history"
                  variant="soft"
                  color="neutral"
                  :aria-label="t('history.open')"
                  :title="t('history.open')"
                  @click="openHistory"
                />
                <UButton icon="i-lucide-trash-2" variant="soft" color="error" :aria-label="t('note.delete')" @click="deleteNote" />
              </template>
            </div>
          </div>

          <div class="mt-2.5 flex flex-wrap items-center gap-2 text-sm text-muted">
            <!-- Coloured by the palette (main.css, .kb-badge): a tint of
                 their tone in the classic one, grey with the tone in the icon
                 alone in the calm ones. -->
            <UBadge
              v-if="tier"
              :icon="tier.icon"
              :label="tier.label"
              color="neutral"
              variant="soft"
              class="kb-badge font-bold"
              :style="{ '--kb-tone': TONE[tier.color] }"
            />
            <UBadge
              v-if="noteMeta.status"
              :icon="STATUS_LOOK[noteMeta.status].icon"
              :label="t(`status.${noteMeta.status}`)"
              color="neutral"
              variant="soft"
              class="kb-badge font-bold"
              :style="{ '--kb-tone': TONE[STATUS_LOOK[noteMeta.status].color] }"
            />
            <UBadge
              v-if="noteMeta.is_shared && noteMeta.visibility !== 'PUBLIC'"
              icon="i-lucide-link"
              :label="t('note.sharedLink')"
              color="neutral"
              variant="soft"
              class="font-bold"
            />
            <span>{{ t("note.updated", { date: formattedDate }) }}</span>
            <NoteTocMenu
              v-if="tocShown"
              :entries="tocEntries"
              :current="tocCurrent"
              class="ms-auto xl:hidden"
              @go="goToHeading"
            />
          </div>

          <!-- Its tags: each a search for the notes carrying it. -->
          <div v-if="noteMeta.tags.length" class="mt-2.5 flex flex-wrap items-center gap-1.5" role="list" :aria-label="t('tags.label')">
            <UButton
              v-for="tag in noteMeta.tags"
              :key="tag"
              role="listitem"
              size="xs"
              color="neutral"
              variant="ghost"
              :label="`#${tag}`"
              :title="t('tags.show', { tag })"
              class="kb-tag rounded-(--radius-chip) font-bold"
              @click="showTag(tag)"
            />
          </div>

          <!-- Its versions, when it has more than one: the one shown is
               marked, the original says so. -->
          <div
            v-if="noteMeta.languages.length > 1"
            class="mt-2.5 flex flex-wrap items-center gap-1.5"
            role="group"
            :aria-label="t('note.versions')"
          >
            <UButton
              v-for="lang in noteMeta.languages"
              :key="lang"
              size="xs"
              :icon="LOCALE_FLAGS[lang]"
              :label="lang === noteMeta.original_language ? `${LOCALE_NAMES[lang]} · ${t('note.original')}` : LOCALE_NAMES[lang]"
              :variant="lang === noteMeta.language ? 'soft' : 'ghost'"
              :color="lang === noteMeta.language ? 'primary' : 'neutral'"
              :aria-pressed="lang === noteMeta.language"
              @click="showVersion(lang)"
            />
          </div>

          <!-- Not in the interface's language yet. -->
          <div
            v-if="untranslated"
            class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-(--radius-box) bg-primary/8 px-3.5 py-2.5 text-sm text-toned"
          >
            <UIcon name="i-lucide-languages" class="size-4 shrink-0 text-primary" />
            <span class="min-w-0 flex-1">{{
              t("note.notTranslated", {
                language: t(`languageIn.${currentLocale()}`),
                original: t(`languageIn.${noteMeta.language}`),
              })
            }}</span>
            <UButton
              v-if="loggedIn"
              size="xs"
              color="primary"
              variant="soft"
              icon="i-lucide-languages"
              :label="t('note.translate')"
              :loading="loadingEdit"
              @click="startEdit(noteMeta, currentLocale())"
            />
          </div>

          <p v-if="noteMeta.description" class="mt-3 text-base leading-relaxed text-toned">
            {{ noteMeta.description }}
          </p>
        </header>

        <div ref="body" class="surface px-5 pt-3 pb-6 sm:px-9 sm:pt-4 sm:pb-8">
          <NoteContent
            :id="id"
            ref="noteContent"
            :key="noteMeta.updated_at"
            :content="noteMeta.content"
            :updated-at="noteMeta.updated_at"
            :title="noteMeta.title"
            @outline="setOutline"
          />
        </div>

        <NoteBacklinks v-if="backlinks.length" :items="backlinks" class="mt-4 sm:mt-5" />
        <NoteGraph :note="noteMeta" :backlinks="backlinks" class="mt-4 sm:mt-5" />

        <NoteHistory v-if="historyAsked" v-model:open="historyOpen" :note="noteMeta" @restored="onRestored" />

        <!-- Notes on the same subjects, wherever they are filed. -->
        <section v-if="related.length" class="surface mt-5 px-5 py-4 sm:px-9" :aria-label="t('related.heading')">
          <h2 class="text-base font-black tracking-tight text-highlighted">{{ t("related.heading") }}</h2>
          <p class="text-xs text-muted">{{ t("related.hint") }}</p>
          <ul class="mt-2.5 space-y-1">
            <li v-for="note in related" :key="note.id">
              <RouterLink
                :to="`/${note.slug}`"
                class="flex items-baseline gap-2 rounded-(--radius-chip) px-2 py-1.5 transition-colors hover:bg-elevated"
              >
                <UIcon name="i-lucide-file-text" class="size-4 shrink-0 self-center text-dimmed" />
                <span class="font-bold text-highlighted">{{ note.title }}</span>
                <span v-if="note.folder" class="truncate text-xs text-muted">{{ note.folder }}</span>
              </RouterLink>
            </li>
          </ul>
        </section>
      </article>

    </template>

    <div v-else class="grid place-items-center py-24" aria-busy="true">
      <span class="size-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  </div>
</template>
