<script setup lang="ts">
// The quick switcher: Nuxt UI's command palette in a modal, opened by
// Ctrl/⌘ K or Ctrl/⌘ O (App.vue) and the header's search button. It goes
// to a note by its title — the notes opened lately first — or by the words
// in it (the search API, as the sidebar asks it), and does the app's few
// actions. What it lists is lib/command-palette.ts's; this draws it, the matched
// letters of a title marked as text.
import { computed, watch } from "vue";
import { useRouter } from "vue-router";

import { useAuth } from "../composables/useAuth";
import { useExport } from "../composables/useExport";
import { useQuickSwitcher } from "../composables/useQuickSwitcher";
import { useRecentNotes } from "../composables/useRecentNotes";
import { createSearch } from "../composables/useSearch";
import { useTheme } from "../composables/useTheme";
import { useVault } from "../composables/useVault";
import { currentLocale, LOCALE_FLAGS, LOCALE_NAMES, LOCALES, setLocale, t } from "../lib/i18n";
import { titleRuns } from "../lib/note-match";
import { paletteGroups, type PaletteAction, type PaletteItem } from "../lib/command-palette";

const { open } = useQuickSwitcher();
const router = useRouter();
const { loggedIn } = useAuth();
const { tree, loadTree } = useVault();
const { recent } = useRecentNotes();
const { dark, toggle: toggleTheme } = useTheme();
const { exportAll } = useExport();

// Its own search, as the sidebar's: debounced, the latest query winning.
const search = createSearch(8);

watch(
  open,
  (shown) => {
    if (shown) void loadTree();
    else search.clear();
  },
  { immediate: true },
);

function go(path: string) {
  open.value = false;
  void router.push(path);
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const actions = computed<PaletteAction[]>(() => {
  const list: PaletteAction[] = [];
  if (loggedIn.value) {
    list.push({ id: "new", label: t("switcher.newNote"), icon: "i-lucide-plus", onSelect: () => go("/new") });
  }
  list.push(
    { id: "home", label: t("switcher.home"), icon: "i-lucide-house", onSelect: () => go("/") },
    {
      id: "theme",
      label: dark.value ? t("switcher.lightTheme") : t("switcher.darkTheme"),
      icon: dark.value ? "i-lucide-sun" : "i-lucide-moon",
      keywords: [t("switcher.theme")],
      onSelect: toggleTheme,
    },
    {
      id: "language",
      label: t("language.label"),
      icon: LOCALE_FLAGS[currentLocale()],
      children: LOCALES.map((locale) => ({
        id: `language-${locale}`,
        label: LOCALE_NAMES[locale],
        icon: LOCALE_FLAGS[locale],
        active: locale === currentLocale(),
        onSelect: () => {
          setLocale(locale);
          open.value = false;
        },
      })),
    },
  );
  if (loggedIn.value) {
    list.push({
      id: "export",
      label: t("export.all"),
      icon: "i-lucide-folder-down",
      onSelect: () => {
        open.value = false;
        exportAll();
      },
    });
  }
  return list;
});

const groups = computed(() =>
  paletteGroups({
    query: search.query.value,
    notes: tree.value ?? [],
    recent: recent.value,
    found: search.results.value,
    searching: search.searching.value,
    actions: actions.value,
    open: (note) => go(`/${note.slug}`),
    words: {
      recent: t("switcher.recent"),
      notes: t("switcher.notes"),
      content: t("switcher.content"),
      actions: t("switcher.actions"),
      searching: t("search.searching"),
    },
    icons: { note: "i-lucide-file-text", recent: "i-lucide-history", text: "i-lucide-text-search" },
  }),
);

const runs = (item: PaletteItem) => titleRuns(item.label ?? "", item.hits ?? []);
</script>

<template>
  <UModal
    v-model:open="open"
    :title="t('switcher.title')"
    :description="t('switcher.description')"
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #content>
      <UCommandPalette
        v-model:search-term="search.query.value"
        :groups="groups"
        :placeholder="t('switcher.placeholder')"
        :close="{ size: 'sm', color: 'neutral', variant: 'ghost' }"
        class="max-h-[min(30rem,80dvh)]"
        @update:open="open = $event"
      >
        <template #note-label="{ item, ui }">
          <span :class="ui.itemLabelBase()">
            <template v-for="(run, i) in runs(item)" :key="i">
              <mark v-if="run.hit" class="rounded-sm bg-primary/15 text-inherit">{{ run.text }}</mark>
              <template v-else>{{ run.text }}</template>
            </template>
          </span>
          <span v-if="item.suffix" :class="ui.itemLabelSuffix()">{{ item.suffix }}</span>
        </template>
        <template #empty>
          <p class="py-6 text-center text-sm text-muted">{{ t("switcher.empty") }}</p>
        </template>
        <template #footer>
          <div class="hidden items-center gap-1.5 text-xs text-dimmed sm:flex">
            <UKbd value="↑" size="sm" /><UKbd value="↓" size="sm" />
            <span class="mr-2">{{ t("switcher.move") }}</span>
            <UKbd value="enter" size="sm" />
            <span class="mr-2">{{ t("switcher.choose") }}</span>
            <UKbd value="esc" size="sm" />
            <span>{{ t("switcher.close") }}</span>
            <span class="ml-auto flex items-center gap-1">
              <UKbd :value="isMac ? 'meta' : 'ctrl'" size="sm" /><UKbd value="k" size="sm" />
            </span>
          </div>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>
