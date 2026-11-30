<script setup lang="ts">
// The "Linked from" card under a note: each note that links to it, its title
// a link, its folder, and the line its link is in with the link's own words
// marked. The line is a note's words, so it is drawn as text, never as HTML.
import { plural, t } from "../lib/i18n";
import { markRange } from "../lib/search-marks";
import type { Backlink } from "../lib/types";

defineProps<{ items: Backlink[] }>();
</script>

<template>
  <section class="surface px-3 pt-4 pb-3 sm:px-6 sm:pt-5 sm:pb-4" aria-labelledby="kb-backlinks">
    <h2 id="kb-backlinks" class="flex items-center gap-2 px-2 text-sm font-extrabold text-highlighted sm:px-3">
      <UIcon name="i-lucide-link-2" class="size-4 shrink-0 text-primary" />
      {{ t("backlinks.title") }}
      <span class="text-xs font-bold text-dimmed">{{ plural("backlinks.count", items.length) }}</span>
    </h2>

    <ul class="mt-2 space-y-0.5">
      <!-- The title is the link; its ::after covers the row, so the whole row
           answers a click while the link's name stays the title. -->
      <li
        v-for="item in items"
        :key="item.id"
        class="relative rounded-(--radius-chip) px-2 py-2 transition-colors hover:bg-elevated has-[:focus-visible]:bg-elevated sm:px-3"
      >
        <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <RouterLink
            :to="`/${item.slug}`"
            class="font-bold text-highlighted outline-none after:absolute after:inset-0 after:rounded-(--radius-chip)"
          >
            {{ item.title }}
          </RouterLink>
          <span v-if="item.folder" class="inline-flex min-w-0 items-center gap-1 text-xs text-muted">
            <UIcon name="i-lucide-folder" class="size-3 shrink-0" />
            <span class="truncate">{{ item.folder }}</span>
          </span>
        </div>
        <p v-if="item.context" class="mt-0.5 text-sm leading-relaxed text-toned">
          <template v-for="(run, i) in markRange(item.context, item.link[0], item.link[1])" :key="i">
            <mark v-if="run.hit" class="rounded-sm bg-primary/15 font-bold text-inherit">{{ run.text }}</mark>
            <template v-else>{{ run.text }}</template>
          </template>
        </p>
      </li>
    </ul>
  </section>
</template>
