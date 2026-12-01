<script setup lang="ts">
/**
 * A note's history: how the version on the page read before each change,
 * newest first, who made the change and how, and the one picked compared
 * with the note as it is now — line by line, the words that changed marked —
 * with a way to put it back.
 *
 * Loaded only when it is first opened (NotePage). Every word of a note, old
 * or new, reaches the DOM as text: the comparison is built from lib/diff's
 * pieces, never as HTML.
 */
import { useToast } from "@nuxt/ui/composables";
import { computed, ref, watch } from "vue";

import { authorOf, useNoteHistory } from "../composables/useNoteHistory";
import type { DiffLine, DiffRow } from "../lib/diff";
import { ApiError } from "../lib/http";
import { formatMoment, formatRelative, plural, t } from "../lib/i18n";
import type { Note } from "../lib/types";

const props = defineProps<{ note: Note }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ restored: [note: Note] }>();

const { state, revisions, selectedId, selected, loadingRevision, restoring, rows, fields, load, select, restore } =
  useNoteHistory(props.note.id, () => props.note);

// The moment "5 minutes ago" is counted from: when the panel was opened.
const now = ref(Date.now());

watch(
  open,
  (isOpen) => {
    if (isOpen) {
      now.value = Date.now();
      void load(props.note.language);
    } else {
      void select(null);
    }
  },
  { immediate: true },
);

const description = computed(() =>
  props.note.language === props.note.original_language
    ? t("history.description")
    : t("history.descriptionVersion", { language: t(`languageIn.${props.note.language}`) }),
);

const picked = computed(() => revisions.value.find((row) => row.id === selectedId.value) ?? null);

// Folded runs of unchanged lines the reader opened, by their place in `rows`.
const expanded = ref(new Set<number>());
watch(selectedId, () => (expanded.value = new Set()));

function linesOf(row: DiffRow, index: number): DiffLine[] {
  if (row.kind !== "gap") return [row];
  return expanded.value.has(index) ? row.lines : [];
}

// Nothing a restore would bring back is different: there is nothing to do.
const unchanged = computed(() => !rows.value.length && fields.value.every((field) => !field.restored));

const LINE_LOOK = {
  same: { row: "text-toned", mark: "", word: "" },
  del: { row: "bg-error/10 text-default", mark: "text-error", word: "rounded-sm bg-error/25" },
  add: { row: "bg-success/10 text-default", mark: "text-success", word: "rounded-sm bg-success/25" },
} as const;
const MARK = { same: " ", del: "−", add: "+" } as const;

const toast = useToast();
async function onRestore() {
  try {
    const note = await restore();
    if (!note) return;
    emit("restored", note);
    toast.add({ title: t("history.restored"), icon: "i-lucide-check", color: "success" });
  } catch (e) {
    toast.add({
      title: t("history.restoreFailed"),
      description: e instanceof ApiError ? e.message : undefined,
      color: "error",
    });
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="t('history.title')"
    :description="description"
    :ui="{
      content: 'max-w-5xl h-[calc(100dvh-2rem)] sm:h-[min(calc(100dvh-4rem),46rem)]',
      body: 'flex min-h-0 overflow-hidden p-0 sm:p-0',
    }"
  >
    <template #body>
      <!-- The versions. On a phone the list and the comparison take turns. -->
      <nav
        class="min-h-0 shrink-0 overflow-y-auto border-default lg:block lg:w-72 lg:border-e"
        :class="selectedId === null ? 'w-full' : 'hidden'"
        :aria-label="t('history.title')"
      >
        <div v-if="state === 'loading' || state === 'idle'" class="grid place-items-center py-16" aria-busy="true">
          <span class="size-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
        <div v-else-if="state !== 'ready' || !revisions.length" class="flex flex-col items-center gap-3 px-6 py-14 text-center">
          <UIcon
            :name="state === 'forbidden' ? 'i-lucide-lock' : state === 'failed' ? 'i-lucide-cloud-off' : 'i-lucide-history'"
            class="size-8 text-dimmed"
          />
          <p class="max-w-xs text-sm text-muted">
            {{ state === "forbidden" ? t("history.notAllowed") : state === "failed" ? t("history.failed") : t("history.empty") }}
          </p>
          <UButton
            v-if="state === 'failed'"
            size="sm"
            color="neutral"
            variant="soft"
            icon="i-lucide-rotate-cw"
            :label="t('history.retry')"
            @click="load(note.language)"
          />
        </div>
        <ul v-else class="space-y-0.5 p-2">
          <li v-for="row in revisions" :key="row.id">
            <button
              type="button"
              class="w-full rounded-(--radius-chip) px-3 py-2 text-start transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none"
              :class="row.id === selectedId ? 'bg-primary/10 hover:bg-primary/15' : ''"
              :aria-current="row.id === selectedId ? 'true' : undefined"
              @click="select(row.id)"
            >
              <span class="flex min-w-0 items-center gap-2">
                <span class="shrink-0 font-bold text-highlighted" :title="formatMoment(row.created_at)">
                  {{ formatRelative(row.created_at, now) }}
                </span>
                <UBadge
                  v-if="row.via === 'token'"
                  icon="i-lucide-bot"
                  :label="row.token ?? ''"
                  size="sm"
                  color="primary"
                  variant="soft"
                  class="min-w-0 font-bold"
                  :ui="{ label: 'truncate' }"
                  :title="t('history.tokenTitle', { token: row.token ?? '' })"
                />
              </span>
              <span class="mt-0.5 block truncate text-sm text-muted">
                {{ t("history.changedBy", { who: authorOf(row) }) }}
              </span>
              <span class="block truncate text-xs text-dimmed">
                <template v-if="row.title !== note.title">“{{ row.title }}” · </template>{{ plural("history.size", row.size) }}
              </span>
            </button>
          </li>
        </ul>
      </nav>

      <!-- The one picked, against the note as it is now. -->
      <section class="min-h-0 min-w-0 flex-1 flex-col lg:flex" :class="selectedId === null ? 'hidden' : 'flex'">
        <div v-if="selectedId === null" class="m-auto max-w-xs px-6 text-center text-sm text-muted">
          <UIcon name="i-lucide-git-compare" class="mx-auto mb-2 size-8 text-dimmed" />
          {{ t("history.pick") }}
        </div>

        <template v-else>
          <header class="border-b border-default px-3 py-2.5 sm:px-4">
            <UButton
              class="-ms-1.5 mb-1.5 lg:hidden"
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-lucide-arrow-left"
              :label="t('history.back')"
              @click="select(null)"
            />
            <div class="flex items-center gap-3">
              <div v-if="picked" class="min-w-0 flex-1">
                <p class="text-sm font-bold text-highlighted">
                  {{ t("history.detail", { when: formatMoment(picked.created_at) }) }}
                </p>
                <p class="truncate text-xs text-muted">
                  {{ t("history.changedBy", { who: authorOf(picked) }) }}<template v-if="picked.token"> · {{ picked.token }}</template>
                </p>
              </div>
              <UButton
                class="ms-auto shrink-0"
                size="sm"
                color="primary"
                icon="i-lucide-undo-2"
                :label="t('history.restore')"
                :loading="restoring"
                :disabled="!selected || unchanged"
                @click="onRestore"
              />
            </div>
          </header>

          <div class="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
            <div v-if="loadingRevision || !selected" class="grid place-items-center py-16" aria-busy="true">
              <span class="size-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>

            <template v-else>
              <!-- The note's own fields that differ, then and now. -->
              <dl v-if="fields.length" class="mb-3 space-y-1.5 text-sm">
                <div v-for="field in fields" :key="field.field" class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <dt class="w-24 shrink-0 font-bold text-muted">{{ t(`history.fields.${field.field}`) }}</dt>
                  <dd class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5">
                    <span class="break-words text-muted line-through decoration-error/60">{{ field.then }}</span>
                    <UIcon name="i-lucide-arrow-right" class="size-3 shrink-0 self-center text-dimmed" />
                    <span class="break-words text-highlighted">{{ field.now }}</span>
                    <span v-if="!field.restored" class="text-xs text-dimmed">({{ t("history.notRestored") }})</span>
                  </dd>
                </div>
              </dl>

              <p v-if="!rows.length" class="rounded-(--radius-box) bg-elevated px-3 py-2.5 text-sm text-muted">
                {{ t("history.same") }}
              </p>

              <template v-else>
                <div class="mb-2 flex flex-wrap items-center gap-3 text-xs text-muted">
                  <span class="inline-flex items-center gap-1.5">
                    <span class="size-2.5 rounded-sm bg-error/40" />{{ t("history.legendOld") }}
                  </span>
                  <span class="inline-flex items-center gap-1.5">
                    <span class="size-2.5 rounded-sm bg-success/40" />{{ t("history.legendNow") }}
                  </span>
                </div>
                <div class="overflow-hidden rounded-(--radius-box) border border-default font-mono text-xs leading-relaxed">
                  <template v-for="(row, i) in rows" :key="i">
                    <button
                      v-if="row.kind === 'gap' && !expanded.has(i)"
                      type="button"
                      class="flex w-full items-center gap-2 bg-elevated/60 px-3 py-1 text-start font-sans text-muted transition-colors hover:bg-elevated"
                      @click="expanded = new Set([...expanded, i])"
                    >
                      <UIcon name="i-lucide-unfold-vertical" class="size-3.5" />
                      {{ plural("history.unchanged", row.lines.length) }}
                    </button>
                    <div
                      v-for="line in linesOf(row, i)"
                      :key="`${line.oldNo}:${line.newNo}`"
                      class="grid grid-cols-[1.25rem_minmax(0,1fr)] sm:grid-cols-[2.75rem_2.75rem_1.25rem_minmax(0,1fr)]"
                      :class="LINE_LOOK[line.kind].row"
                    >
                      <span class="hidden pe-2 text-end text-dimmed select-none sm:block">{{ line.oldNo ?? "" }}</span>
                      <span class="hidden pe-2 text-end text-dimmed select-none sm:block">{{ line.newNo ?? "" }}</span>
                      <span class="text-center select-none" :class="LINE_LOOK[line.kind].mark" aria-hidden="true">{{
                        MARK[line.kind]
                      }}</span>
                      <span class="pe-3 break-words whitespace-pre-wrap">
                        <span v-if="line.kind !== 'same'" class="sr-only">{{
                          line.kind === "del" ? t("history.legendOld") : t("history.legendNow")
                        }}: </span>
                        <template v-if="line.parts">
                          <span v-for="(part, k) in line.parts" :key="k" :class="part.changed ? LINE_LOOK[line.kind].word : ''">{{
                            part.text
                          }}</span>
                        </template>
                        <template v-else>{{ line.text || " " }}</template>
                      </span>
                    </div>
                  </template>
                </div>
              </template>
            </template>
          </div>
        </template>
      </section>
    </template>
  </UModal>
</template>
