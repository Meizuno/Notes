<script setup lang="ts">
// The interface's language, for everybody — signed in or reading a public
// note — so it sits in the header beside the account, not inside it. The
// choice is a cookie (lib/i18n.ts) and applies at once, no reload.
import { computed } from "vue";

import { currentLocale, LOCALE_FLAGS, LOCALE_NAMES, LOCALES, setLocale, t } from "../lib/i18n";

const items = computed(() =>
  LOCALES.map((locale) => ({
    label: LOCALE_NAMES[locale],
    icon: LOCALE_FLAGS[locale],
    type: "checkbox" as const,
    checked: locale === currentLocale(),
    onSelect: () => setLocale(locale),
  })),
);
</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'end' }">
    <UButton
      :icon="LOCALE_FLAGS[currentLocale()]"
      variant="ghost"
      color="neutral"
      :aria-label="t('language.label')"
      :title="t('language.label')"
    />
  </UDropdownMenu>
</template>
