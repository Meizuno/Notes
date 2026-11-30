<script setup lang="ts">
// Home page = the vault overview. The folder tree lives in the app-wide
// navigation sidebar (AppSidebar), so the home page is just the force-directed
// graph filling the content area.
import { computed, onMounted } from "vue";

import HomeGraphView from "../components/HomeGraphView.vue";
import { useVault } from "../composables/useVault";
import { setHead, siteOrigin } from "../lib/head";
import { plural, t } from "../lib/i18n";

const { tree, loadTree } = useVault();
onMounted(() => void loadTree());

// What the graph holds, in a line under the title.
const summary = computed(() => {
  if (!tree.value) return "";
  const notes = tree.value.length;
  const folders = new Set(tree.value.flatMap((n) => (n.folder ? [n.folder.split("/")[0]] : []))).size;
  const counted = plural("home.notes", notes);
  return folders ? plural("home.inFolders", folders, { notes: counted }) : counted;
});

const siteUrl = siteOrigin();
setHead({
  title: "Notes",
  description: t("home.description"),
  ogTitle: "Notes",
  ogDescription: t("home.shortDescription"),
  ogType: "website",
  ogUrl: siteUrl || undefined,
  robots: "index, follow",
  canonical: siteUrl ? `${siteUrl}/` : undefined,
});
</script>

<template>
  <section class="space-y-4">
    <div class="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 px-1">
      <div class="min-w-0">
        <h1 class="text-2xl font-black tracking-tight text-highlighted sm:text-3xl">{{ t("home.title") }}</h1>
        <p class="mt-0.5 text-sm text-muted">
          {{ summary }}<span v-if="summary" class="hidden sm:inline"> · {{ t("home.hint") }}</span>
        </p>
      </div>
    </div>
    <div class="surface relative h-[calc(100dvh-var(--app-header)-9.5rem)] min-h-[22rem] overflow-hidden">
      <HomeGraphView />
    </div>
  </section>
</template>
