<script setup lang="ts">
import { useToast } from "@nuxt/ui/composables";
import * as uiLocales from "@nuxt/ui/locale";
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterView, useRoute, useRouter } from "vue-router";

import AppHeader from "./components/AppHeader.vue";
import AppSidebar from "./components/AppSidebar.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import DevSignIn from "./components/DevSignIn.vue";
import RouteAnnouncer from "./components/RouteAnnouncer.vue";
import { useQuickSwitcher } from "./composables/useQuickSwitcher";
import { trackRecentNotes } from "./composables/useRecentNotes";
import { useSearch } from "./composables/useSearch";
import { useSidebar } from "./composables/useSidebar";
import { useVault } from "./composables/useVault";
import { currentLocale, t } from "./lib/i18n";
import { installPrintSetup } from "./lib/print";

const route = useRoute();
const router = useRouter();
const toast = useToast();

// A sign-in that failed comes back to the home page with ?auth_error=<code>
// (there is no sign-in page to show it on): said once, then taken out of the
// address so a reload does not say it again.
function signInError(code: string): { title: string; description: string } {
  return code === "not_allowed"
    ? { title: t("signIn.notAllowedTitle"), description: t("signIn.notAllowed") }
    : { title: t("signIn.failedTitle"), description: t("signIn.tryAgain") };
}
watch(
  () => route.query.auth_error,
  (code) => {
    if (typeof code !== "string") return;
    toast.add({ ...signInError(code), color: "error", icon: "i-lucide-circle-alert" });
    const query = { ...route.query };
    delete query.auth_error;
    void router.replace({ query });
  },
  { immediate: true },
);

// "/" anywhere outside a field jumps to the search box — in the aside on
// large screens, in the slide-over (opened for it) on small ones. Ctrl/⌘+K
// opens the quick switcher, and closes it again; in the note's text the
// editor keeps Ctrl/⌘+K for a link (NoteForm stops it there), so Ctrl/⌘+O,
// the quick switcher's key in Obsidian, opens it from anywhere.
const { requestFocus } = useSearch();
const { open: sidebarOpen } = useSidebar();
const { open: paletteOpen, toggle: togglePalette } = useQuickSwitcher();
function onShortcut(e: KeyboardEvent) {
  const target = e.target;
  const typing = target instanceof Element && !!target.closest("input, textarea, select, [contenteditable='true']");
  const slash = e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey;
  const key = e.key.toLowerCase();
  const palette = (key === "k" || key === "o") && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
  if (!slash && !palette) return;
  e.preventDefault();
  if (palette) {
    togglePalette();
    return;
  }
  if (!window.matchMedia("(min-width: 64rem)").matches) sidebarOpen.value = true;
  requestFocus();
}
onMounted(() => window.addEventListener("keydown", onShortcut));
// The print stylesheet's helper: light colours and open <details> on paper.
onBeforeUnmount(installPrintSetup());

// The quick switcher — the command palette, its modal and its search — is a
// chunk of its own, fetched the first time it is opened. The notes opened
// lately are counted from the start, for it and for the editor's `[[`.
const QuickSwitcher = defineAsyncComponent(() => import("./components/QuickSwitcher.vue"));
const paletteWanted = ref(false);
watch(paletteOpen, (open) => {
  if (open) paletteWanted.value = true;
});
onBeforeUnmount(trackRecentNotes(router));

// Nuxt UI's own words (a close button's label, "No data") in the same
// language as ours.
const uiLocale = computed(() => uiLocales[currentLocale()]);

// The tree and the graph title each note in the interface's language where
// it has a version in it (the server reads the cookie): a new language, a
// fresh copy of both.
const { refreshVault } = useVault();
watch(currentLocale, () => void refreshVault());
onBeforeUnmount(() => window.removeEventListener("keydown", onShortcut));
</script>

<template>
  <UApp :toaster="{ position: 'bottom-right' }" :locale="uiLocale">
    <RouteAnnouncer />
    <AppHeader />
    <!-- Forma's sidebar layout: the page beside a sticky aside from lg up. -->
    <div
      class="mx-auto w-full max-w-7xl px-3 pt-4 pb-10 sm:px-6 sm:pt-6 lg:grid lg:grid-cols-[17.5rem_minmax(0,1fr)] lg:items-start lg:gap-6"
    >
      <AppSidebar />
      <main class="min-w-0">
        <!-- Keyed on the path, as NuxtPage keyed its pages: another note is
             a fresh page, not the old one with new props. -->
        <RouterView v-slot="{ Component, route: r }">
          <component :is="Component" :key="r.path" />
        </RouterView>
      </main>
    </div>
    <ConfirmDialog />
    <DevSignIn />
    <QuickSwitcher v-if="paletteWanted" />
  </UApp>
</template>
