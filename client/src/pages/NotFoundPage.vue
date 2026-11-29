<script setup lang="ts">
// A path that is no page of this app (two segments deep, say). The Nuxt app
// answered these with its stock error page; this keeps the shell around the
// message so the way home is still there.
import { setHead } from "../lib/head";
import { t } from "../lib/i18n";

setHead({ title: t("notFound.title"), robots: "noindex, nofollow" });
</script>

<template>
  <div class="surface mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-16 text-center">
    <p class="text-6xl font-black tracking-tight text-highlighted">404</p>
    <p class="text-lg font-extrabold text-highlighted">{{ t("notFound.title") }}</p>
    <UButton to="/" icon="i-lucide-arrow-left" :label="t('notFound.back')" color="neutral" variant="soft" class="mt-2" />
  </div>
</template>
