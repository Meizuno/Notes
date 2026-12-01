<script setup lang="ts">
// Singleton modal driven by `useConfirm()`. Mounted once in App.vue. All
// delete confirmations across the app share this instance.
import { watch } from "vue";

import { useConfirm } from "../composables/useConfirm";
import { t } from "../lib/i18n";

const { _state: state, _settle: settle } = useConfirm();

// Backdrop / ESC closes the modal via UModal's internal handling, which flips
// `state.open` to false. Treat that as "cancel" so the awaiting promise
// resolves with `false`.
watch(
  () => state.open,
  (val) => {
    if (!val && state.resolver) settle(false);
  },
);
</script>

<template>
  <!-- One layer above every other dialog: a confirm is asked from inside
       one at times (the history's restore, a token's revoke), and with the
       same z-index the dialog that asked, later in the page, would cover it. -->
  <UModal
    v-model:open="state.open"
    :title="state.opts?.title"
    :description="state.opts?.description"
    :ui="{ overlay: 'z-[60]', content: 'z-[60]' }"
  >
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton variant="ghost" color="neutral" :label="state.opts?.cancelLabel ?? t('confirm.cancel')" @click="settle(false)" />
        <UButton
          :color="state.opts?.confirmColor ?? 'error'"
          :label="state.opts?.confirmLabel ?? t('confirm.delete')"
          @click="settle(true)"
        />
      </div>
    </template>
  </UModal>
</template>
