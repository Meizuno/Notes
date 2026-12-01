<script setup lang="ts">
// Which template a new note starts from: blank, the app's starters, or the
// owner's notes tagged `template`. Draws the choice; useNoteTemplate fills
// the form with it.
import { computed } from "vue";

import type { TemplateOption } from "../composables/useNoteTemplate";
import { t } from "../lib/i18n";

const props = defineProps<{ options: TemplateOption[][]; loading?: boolean }>();
const chosen = defineModel<string>({ required: true });

// Each kind of template's icon; an owner's own are all one.
const ICONS: Record<string, string> = {
  blank: "i-lucide-file",
  "builtin:meeting": "i-lucide-users",
  "builtin:decision": "i-lucide-scale",
  "builtin:howto": "i-lucide-list-ordered",
  "builtin:daily": "i-lucide-calendar-days",
  "builtin:reading": "i-lucide-book-open",
};
const iconOf = (value: string) => ICONS[value] ?? "i-lucide-file-stack";

const items = computed(() => props.options.map((group) => group.map((o) => ({ ...o, icon: iconOf(o.value) }))));
const many = computed(() => props.options.flat().length > 10);
</script>

<template>
  <div class="flex items-center gap-2 text-sm">
    <span id="kb-template-label" class="text-xs font-extrabold tracking-wide text-muted uppercase">
      {{ t("templates.label") }}
    </span>
    <USelectMenu
      v-model="chosen"
      :items="items"
      value-key="value"
      :icon="iconOf(chosen)"
      :loading="loading"
      :search-input="many ? { placeholder: t('templates.search') } : false"
      :content="{ align: 'start' }"
      variant="soft"
      size="sm"
      class="w-52 max-w-full"
      :ui="{ content: 'min-w-64' }"
      aria-labelledby="kb-template-label"
    />
  </div>
</template>
