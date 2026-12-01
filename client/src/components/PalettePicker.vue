<script setup lang="ts">
// The app's colours, beside the language in the header: three palettes on a
// three-way toggle, with a line saying what the one chosen does. Applies at
// once, no reload (lib/palette.ts).
import { computed } from "vue";

import { t } from "../lib/i18n";
import { currentPalette, PALETTES, setPalette, type Palette } from "../lib/palette";

const items = computed(() => PALETTES.map((value) => ({ label: t(`palette.${value}.label`), value })));

const chosen = computed({
  get: () => currentPalette(),
  set: (value: string | number) => setPalette(value as Palette),
});
</script>

<template>
  <UPopover :content="{ align: 'end' }">
    <UButton icon="i-lucide-palette" variant="ghost" color="neutral" :aria-label="t('palette.title')" :title="t('palette.title')" />

    <template #content>
      <div class="w-72 max-w-[calc(100vw-2rem)] space-y-2.5 p-3">
        <p class="text-xs font-extrabold tracking-wide text-muted uppercase">{{ t("palette.title") }}</p>
        <UTabs v-model="chosen" :items="items" :content="false" size="sm" class="w-full" />
        <p class="text-sm text-toned">{{ t(`palette.${chosen}.hint`) }}</p>
      </div>
    </template>
  </UPopover>
</template>
