<script setup lang="ts">
import { useToast } from "@nuxt/ui/composables";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from "vue";

import { useImagePaste, type TextareaHost } from "../composables/useImagePaste";
import { UPLOAD_TYPES } from "../composables/useImageUpload";
import { useLinkSuggest } from "../composables/useLinkSuggest";
import { useMarkdownFormatter } from "../composables/useMarkdownFormatter";
import { useScrollSync } from "../composables/useScrollSync";
import { useStickyTables } from "../composables/useStickyTables";
import { useVault } from "../composables/useVault";
import { LOCALE_FLAGS, LOCALE_NAMES, LOCALES, t } from "../lib/i18n";
import { applyMarkdown, type MarkdownAction } from "../lib/markdown-edit";
import { NOTE_STATUSES, type Language, type NoteStatus, type Visibility } from "../lib/types";
import LinkSuggest from "./LinkSuggest.vue";
import MarkdownPreview from "./MarkdownPreview.vue";

const props = defineProps<{
  saving?: boolean;
  submitLabel?: string;
  /** Editing the note's version in this language, not the note as written:
   *  folder, visibility and sharing are the note's, and are not offered. */
  translation?: Language | null;
  /** That version is there already, so it can be removed. */
  canDeleteTranslation?: boolean;
}>();

const emit = defineEmits<{
  submit: [];
  cancel: [];
  deleteTranslation: [];
}>();

const title = defineModel<string>("title", { default: "" });
const folder = defineModel<string>("folder", { default: "" });
const description = defineModel<string>("description", { default: "" });
const content = defineModel<string>("content", { default: "" });
const visibility = defineModel<Visibility>("visibility", { default: "PROTECTED" });
const shared = defineModel<boolean>("shared", { default: false });
const language = defineModel<Language>("language", { default: "en" });
const tags = defineModel<string[]>("tags", { default: () => [] });
const status = defineModel<NoteStatus | null>("status", { default: null });

// The vault's tags, offered as one is typed; any new one is accepted, kept as
// the server keeps it (lower-cased, no #), so "#DDD" and "ddd" are one tag.
const { tags: vaultTags, loadTags } = useVault();
onMounted(() => void loadTags());
const tagChoices = computed(() => {
  const known = (vaultTags.value ?? []).map((t) => t.tag);
  return [...new Set([...known, ...tags.value])];
});
const asTag = (raw: string) => raw.trim().replace(/^#+/, "").toLowerCase().split(/\s+/).filter(Boolean).join("-");
function addTag(raw: string) {
  const tag = asTag(raw);
  if (tag && !tags.value.includes(tag)) tags.value = [...tags.value, tag];
}

const STATUS_ICON: Record<NoteStatus | "none", string> = {
  none: "i-lucide-circle-dashed",
  draft: "i-lucide-pencil-line",
  ready: "i-lucide-circle-check",
  archived: "i-lucide-archive",
};
const statusMenu = computed(() =>
  [null, ...NOTE_STATUSES].map((s) => ({
    label: t(`status.${s ?? "none"}`),
    icon: STATUS_ICON[s ?? "none"],
    type: "checkbox" as const,
    checked: s === status.value,
    onSelect: () => {
      status.value = s;
    },
  })),
);

const languageMenu = computed(() =>
  LOCALES.map((l) => ({
    label: LOCALE_NAMES[l],
    icon: LOCALE_FLAGS[l],
    type: "checkbox" as const,
    checked: l === language.value,
    onSelect: () => {
      language.value = l;
    },
  })),
);

// PUBLIC notes are shareable by definition — force the switch on (and the
// template disables it) so its state can't contradict the tier. The server
// enforces the same invariant; this just keeps the UI honest.
watch(visibility, (v) => {
  if (v === "PUBLIC") shared.value = true;
});

// Single source of truth for the visibility dropdown's icon + label per tier;
// both the trigger button and the menu items pull from it.
// The words are the catalogue's (visibility.*), looked up as they are drawn,
// so a change of language reaches an open editor too.
const VISIBILITY_ICON: Record<Visibility, string> = {
  PRIVATE: "i-lucide-lock",
  PROTECTED: "i-lucide-users",
  PUBLIC: "i-lucide-globe",
};
const visibilityMenu = computed(() =>
  (["PRIVATE", "PROTECTED", "PUBLIC"] as const).map((v) => ({
    label: t(`visibility.${v}.label`),
    icon: VISIBILITY_ICON[v],
    description: t(`visibility.${v}.description`),
    onSelect: () => {
      visibility.value = v;
    },
  })),
);

// On large screens the text and its preview sit side by side; on small ones
// this picks which of the two shows.
const mode = ref<"edit" | "preview">("edit");
const editorRef = useTemplateRef<TextareaHost>("editor");
// Pasted, dropped or chosen images are uploaded; the note shows each by its
// /api/files/ path. One that cannot be is said so, and its placeholder goes.
const { displayContent, dragging, uploading, addImages } = useImagePaste(content, editorRef, {
  onError: (file, reason) =>
    toast.add({ title: t("editor.image.failed", { name: file.name || "image" }), description: reason, color: "error" }),
});
const imagePicker = useTemplateRef<HTMLInputElement>("imagePicker");
function onImagesPicked() {
  const input = imagePicker.value;
  const files = Array.from(input?.files ?? []);
  // Emptied, so choosing the same file again is a change too.
  if (input) input.value = "";
  if (files.length) void addImages(files);
}

// The preview follows the text a beat behind, so typing never waits on a
// re-render (and on Shiki re-highlighting a code block).
const previewSource = ref(content.value);
let previewTimer: ReturnType<typeof setTimeout> | undefined;
watch(content, (value) => {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    previewSource.value = value;
  }, 150);
});
onBeforeUnmount(() => clearTimeout(previewTimer));

// Side by side, the preview scrolls with the text and has no scroll of its own.
const previewPane = useTemplateRef<HTMLElement>("previewPane");
useStickyTables(previewPane);
const { active: scrollSynced } = useScrollSync({
  editor: () => textareaEl(),
  pane: previewPane,
  text: displayContent,
});

// `[[` lists the vault's notes at the caret and writes the chosen one in as
// a Markdown link (useLinkSuggest).
const editorBox = useTemplateRef<HTMLElement>("editorBox");
const links = reactive(useLinkSuggest({ editor: () => textareaEl(), text: displayContent, box: editorBox }));

// ── the toolbar ─────────────────────────────────────────────────────────────
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? "meta" : "ctrl";

interface Tool {
  action: MarkdownAction;
  icon: string;
  kbds?: string[];
}
// Groups, drawn with a divider between them. Each tool's name is
// editor.tools.<action>, looked up as it is drawn.
const TOOLS: Tool[][] = [
  [
    { action: "heading", icon: "i-lucide-heading" },
    { action: "bold", icon: "i-lucide-bold", kbds: [MOD, "b"] },
    { action: "italic", icon: "i-lucide-italic", kbds: [MOD, "i"] },
    { action: "strike", icon: "i-lucide-strikethrough" },
  ],
  [
    { action: "link", icon: "i-lucide-link", kbds: [MOD, "k"] },
    { action: "code", icon: "i-lucide-code" },
    { action: "codeblock", icon: "i-lucide-square-code" },
    { action: "chart", icon: "i-lucide-chart-column" },
    { action: "diagram", icon: "i-lucide-workflow" },
    { action: "quote", icon: "i-lucide-quote" },
  ],
  [
    { action: "bullet", icon: "i-lucide-list" },
    { action: "numbered", icon: "i-lucide-list-ordered" },
    { action: "task", icon: "i-lucide-list-checks" },
  ],
];
const toolLabel = (tool: Tool) => t(`editor.tools.${tool.action}`);

// A note's sources, an aside in a box, a formula (lib/markdown-edit.ts): the
// last group of buttons, and on a phone, where the row is full already, one
// menu instead.
const INSERTS: Tool[] = [
  { action: "footnote", icon: "i-lucide-superscript" },
  { action: "callout", icon: "i-lucide-info" },
  { action: "math", icon: "i-lucide-sigma" },
];
// The edit waits for the menu to close: until then the menu holds the focus,
// and the text could not take it back.
let inserting: MarkdownAction | null = null;
const insertMenu = computed(() =>
  INSERTS.map((tool) => ({
    label: toolLabel(tool),
    icon: tool.icon,
    onSelect: () => {
      inserting = tool.action;
    },
  })),
);
function afterInsertMenu(e: Event) {
  const action = inserting;
  inserting = null;
  if (!action) return;
  // The text keeps the focus apply() gives it, rather than the menu's button.
  e.preventDefault();
  void apply(action);
}

function textareaEl(): HTMLTextAreaElement | null {
  const host = editorRef.value;
  return host?.textareaRef ?? host?.$el?.querySelector("textarea") ?? null;
}

/**
 * Apply a toolbar action at the selection. The changed stretch is typed in
 * with insertText where the browser has it, so Ctrl+Z undoes a toolbar edit
 * like any other; where it has not, the text is set outright.
 */
async function apply(action: MarkdownAction) {
  const el = textareaEl();
  if (!el) return;
  const before = displayContent.value;
  const edit = applyMarkdown(before, el.selectionStart, el.selectionEnd, action);
  if (edit.text === before) return;

  let head = 0;
  while (head < before.length && head < edit.text.length && before[head] === edit.text[head]) head++;
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < edit.text.length - head &&
    before[before.length - 1 - tail] === edit.text[edit.text.length - 1 - tail]
  )
    tail++;

  el.focus();
  el.setSelectionRange(head, before.length - tail);
  let typed = false;
  try {
    typed = document.execCommand("insertText", false, edit.text.slice(head, edit.text.length - tail));
  } catch {
    typed = false;
  }
  if (!typed || el.value !== edit.text) displayContent.value = edit.text;
  await nextTick();
  el.focus();
  el.setSelectionRange(edit.start, edit.end);
}

// Shortcuts while the editor has focus: save anywhere in the form, and the
// formatting keys in the text. Kept from reaching the window, where ⌘K would
// otherwise open the search.
function onKeydown(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "s") {
    e.preventDefault();
    onSubmit();
    return;
  }
  const inText = e.target instanceof HTMLTextAreaElement;
  const action: MarkdownAction | null = !inText
    ? null
    : key === "b"
      ? "bold"
      : key === "i"
        ? "italic"
        : key === "k"
          ? "link"
          : null;
  if (!action) return;
  e.preventDefault();
  e.stopPropagation();
  void apply(action);
}

const { format, formatting } = useMarkdownFormatter();
const toast = useToast();

// Folder suggestions: every existing folder path plus its parent prefixes.
// Reuses the sidebar's tree (useVault), so no extra HTTP round-trip.
const { tree: notes, loadTree } = useVault();
onMounted(() => void loadTree());

const folderOptions = computed(() => {
  const set = new Set<string>();
  for (const n of notes.value ?? []) {
    if (!n.folder) continue;
    let cumulative = "";
    for (const part of n.folder.split("/").filter(Boolean)) {
      cumulative = cumulative ? `${cumulative}/${part}` : part;
      set.add(cumulative);
    }
  }
  return [...set].sort();
});

async function onFormat() {
  if (!content.value.trim() || formatting.value) return;
  try {
    content.value = await format(content.value);
  } catch (err) {
    toast.add({ title: t("editor.formatFailed"), description: (err as Error).message, color: "error" });
  }
}

function onSubmit() {
  // Not while an image is still on its way: its placeholder would be saved.
  if (!title.value.trim() || props.saving || uploading.value) return;
  emit("submit");
}
</script>

<template>
  <form
    class="flex flex-col gap-3 lg:h-[calc(100dvh-var(--app-header)-4rem)]"
    @submit.prevent="onSubmit"
    @keydown="onKeydown"
  >
    <!-- Title, place and the two ways out. -->
    <div class="surface shrink-0 px-4 py-3 sm:px-6 sm:py-4">
      <div class="flex items-start gap-2 sm:gap-3">
        <UInput
          v-model="title"
          :placeholder="t('editor.titlePlaceholder')"
          :aria-label="t('editor.titleLabel')"
          variant="none"
          size="xl"
          class="min-w-0 flex-1"
          :ui="{
            base: 'px-0 text-2xl font-black tracking-tight text-highlighted placeholder:text-dimmed sm:text-[1.75rem]',
          }"
        />
        <div class="flex shrink-0 gap-2 pt-1">
          <UButton variant="soft" color="neutral" :label="t('confirm.cancel')" @click="emit('cancel')" />
          <UButton
            type="submit"
            color="primary"
            icon="i-lucide-check"
            :label="submitLabel ?? t('editor.save')"
            :loading="saving"
            :disabled="!title.trim() || uploading > 0"
          />
        </div>
      </div>
      <!-- Which version this is, when it is not the note as written. -->
      <div v-if="translation" class="mt-1 flex flex-wrap items-center gap-2 text-sm">
        <UBadge
          :icon="LOCALE_FLAGS[translation]"
          :label="t('editor.version', { language: t(`languageIn.${translation}`) })"
          color="primary"
          variant="soft"
          class="font-bold"
        />
        <span v-if="!canDeleteTranslation" class="text-muted">{{ t("editor.fromOriginal") }}</span>
      </div>
      <!-- What the page adds above the fields: the new note's template. -->
      <div v-if="$slots.template" class="mt-1.5">
        <slot name="template" />
      </div>
      <div class="mt-2 grid gap-2" :class="translation ? '' : 'sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]'">
        <!-- Native autocomplete: existing folders are offered as the path is
             typed, and any new path is accepted. Slashes nest. -->
        <UInput
          v-if="!translation"
          v-model="folder"
          icon="i-lucide-folder"
          :placeholder="t('editor.folderPlaceholder')"
          :aria-label="t('editor.folderLabel')"
          list="folder-suggestions"
          autocomplete="off"
          variant="soft"
          class="w-full"
        />
        <datalist v-if="!translation" id="folder-suggestions">
          <option v-for="opt in folderOptions" :key="opt" :value="opt" />
        </datalist>
        <UInput
          v-model="description"
          icon="i-lucide-text"
          :placeholder="t('editor.descriptionPlaceholder')"
          :aria-label="t('editor.descriptionLabel')"
          maxlength="500"
          variant="soft"
          class="w-full"
        />
        <UInputMenu
          v-if="!translation"
          v-model="tags"
          :items="tagChoices"
          multiple
          create-item
          icon="i-lucide-tag"
          :placeholder="t('tags.placeholder')"
          :aria-label="t('tags.label')"
          variant="soft"
          class="w-full sm:col-span-2"
          @create="addTag"
        />
      </div>
    </div>

    <!-- The text, its toolbar and its preview. -->
    <div class="surface flex min-h-[65dvh] flex-1 flex-col overflow-hidden lg:min-h-0">
      <div class="flex items-center gap-1 border-b border-default/60 px-2 py-1.5 sm:px-3">
        <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          <template v-for="(group, g) in TOOLS" :key="g">
            <span v-if="g" class="mx-1 h-5 w-px shrink-0 bg-(--ui-border)" aria-hidden="true" />
            <UTooltip v-for="tool in group" :key="tool.action" :text="toolLabel(tool)" :kbds="tool.kbds">
              <UButton
                :icon="tool.icon"
                :aria-label="toolLabel(tool)"
                variant="ghost"
                color="neutral"
                size="sm"
                class="shrink-0"
                :disabled="mode === 'preview'"
                @click="apply(tool.action)"
              />
            </UTooltip>
          </template>
          <span class="mx-1 h-5 w-px shrink-0 bg-(--ui-border)" aria-hidden="true" />
          <UTooltip :text="t('editor.tools.image')">
            <UButton
              icon="i-lucide-image"
              :aria-label="t('editor.tools.image')"
              variant="ghost"
              color="neutral"
              size="sm"
              class="shrink-0"
              :disabled="mode === 'preview'"
              @click="imagePicker?.click()"
            />
          </UTooltip>
          <input
            ref="imagePicker"
            type="file"
            :accept="UPLOAD_TYPES.join(',')"
            multiple
            hidden
            data-image-picker
            @change="onImagesPicked"
          />
          <div class="hidden shrink-0 items-center gap-0.5 sm:flex">
            <UTooltip v-for="tool in INSERTS" :key="tool.action" :text="toolLabel(tool)">
              <UButton
                :icon="tool.icon"
                :aria-label="toolLabel(tool)"
                variant="ghost"
                color="neutral"
                size="sm"
                class="shrink-0"
                :disabled="mode === 'preview'"
                @click="apply(tool.action)"
              />
            </UTooltip>
          </div>
          <UDropdownMenu
            :items="insertMenu"
            :disabled="mode === 'preview'"
            :content="{ onCloseAutoFocus: afterInsertMenu }"
          >
            <UButton
              icon="i-lucide-plus"
              trailing-icon="i-lucide-chevron-down"
              :aria-label="t('editor.tools.insert')"
              variant="ghost"
              color="neutral"
              size="sm"
              class="shrink-0 sm:hidden"
              :disabled="mode === 'preview'"
            />
          </UDropdownMenu>
        </div>
        <UTooltip :text="t('editor.tidy')">
          <UButton
            icon="i-lucide-wand-sparkles"
            variant="ghost"
            color="neutral"
            size="sm"
            class="shrink-0"
            :aria-label="t('editor.format')"
            :loading="formatting"
            :disabled="!displayContent.trim() || mode === 'preview'"
            @click="onFormat"
          />
        </UTooltip>
        <!-- Small screens: write or look. -->
        <div class="flex shrink-0 gap-0.5 rounded-(--radius-control) bg-elevated p-0.5 lg:hidden" role="tablist">
          <button
            v-for="m in (['edit', 'preview'] as const)"
            :key="m"
            type="button"
            role="tab"
            :aria-selected="mode === m"
            class="rounded-(--radius-chip) px-3 py-1 text-xs font-bold transition-colors"
            :class="mode === m ? 'bg-default text-highlighted shadow-sm' : 'text-muted hover:text-highlighted'"
            @click="mode = m"
          >
            {{ m === "edit" ? t("editor.write") : t("editor.preview") }}
          </button>
        </div>
      </div>

      <div class="grid min-h-0 flex-1 lg:grid-cols-2 lg:divide-x lg:divide-default/60">
        <!-- A dragged file shows where it will go. -->
        <div
          ref="editorBox"
          class="relative min-h-0 transition-colors"
          :class="[mode === 'preview' ? 'hidden lg:block' : '', dragging ? 'bg-primary/5 ring-2 ring-inset ring-primary/40' : '']"
        >
          <p
            v-if="dragging"
            class="pointer-events-none absolute inset-x-0 bottom-3 z-10 text-center text-xs font-bold text-primary"
          >
            {{ t("editor.image.drop") }}
          </p>
          <UTextarea
            ref="editor"
            v-model="displayContent"
            :placeholder="t('editor.contentPlaceholder')"
            :aria-label="t('editor.contentLabel')"
            variant="none"
            class="h-full w-full [&>div]:h-full"
            :ui="{
              base: 'h-full min-h-[50dvh] resize-none overscroll-contain px-4 py-4 font-mono text-sm leading-relaxed sm:px-5 lg:min-h-0',
            }"
          />
          <LinkSuggest
            v-if="links.open && links.placement"
            :id="links.listId"
            :items="links.items"
            :active="links.active"
            :placement="links.placement"
            :status="links.status"
            :headings-of="links.target?.title ?? null"
            @choose="links.choose"
            @hover="links.hover"
          />
        </div>
        <div
          ref="previewPane"
          class="relative min-h-0 px-5 py-4 [--prose-sticky-top:0px] sm:px-7"
          :class="[mode === 'edit' ? 'hidden lg:block' : '', scrollSynced ? 'overflow-hidden' : 'overflow-y-auto']"
        >
          <!-- One child, so its size tells the scroll sync the render moved. -->
          <div>
            <p class="mb-2 text-[0.7rem] font-extrabold uppercase tracking-wider text-dimmed">{{ t("editor.preview") }}</p>
            <!-- The size the note is read at (NoteContent). -->
            <div v-if="previewSource.trim()" class="prose max-w-none text-[1.02rem] text-default">
              <MarkdownPreview :value="previewSource" />
            </div>
            <p v-else class="text-sm text-muted italic">{{ t("editor.nothingToPreview") }}</p>
          </div>
        </div>
      </div>

      <!-- Who can read it. -->
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-default/60 px-3 py-2 sm:px-4">
        <template v-if="!translation">
        <UDropdownMenu :items="visibilityMenu" :ui="{ content: 'w-60' }">
          <UButton
            variant="soft"
            color="neutral"
            size="sm"
            :icon="VISIBILITY_ICON[visibility]"
            :label="t(`visibility.${visibility}.label`)"
            trailing-icon="i-lucide-chevron-down"
          />
        </UDropdownMenu>
        <!-- Share-by-link. Orthogonal to the tier, except that PUBLIC forces
             it on (and disables it): a public note is shareable by definition. -->
        <USwitch v-model="shared" size="sm" :label="t('editor.sharedLink')" :disabled="visibility === 'PUBLIC'" />
        <!-- Where it stands. -->
        <UDropdownMenu :items="statusMenu">
          <UButton
            variant="soft"
            color="neutral"
            size="sm"
            :icon="STATUS_ICON[status ?? 'none']"
            :label="t(`status.${status ?? 'none'}`)"
            :aria-label="`${t('status.label')}: ${t(`status.${status ?? 'none'}`)}`"
            trailing-icon="i-lucide-chevron-down"
          />
        </UDropdownMenu>
        <!-- The language it is written in. -->
        <UDropdownMenu :items="languageMenu">
          <UButton
            variant="soft"
            color="neutral"
            size="sm"
            :icon="LOCALE_FLAGS[language]"
            :label="LOCALE_NAMES[language]"
            :title="t('editor.writtenIn')"
            :aria-label="`${t('editor.writtenIn')}: ${LOCALE_NAMES[language]}`"
            trailing-icon="i-lucide-chevron-down"
          />
        </UDropdownMenu>
        </template>
        <UButton
          v-else-if="canDeleteTranslation"
          variant="ghost"
          color="error"
          size="sm"
          icon="i-lucide-trash-2"
          :label="t('editor.deleteVersion')"
          @click="emit('deleteTranslation')"
        />
        <span class="ml-auto hidden text-xs text-muted sm:inline">
          Markdown · <UKbd :value="MOD" size="sm" /> <UKbd value="s" size="sm" /> {{ t("editor.saves") }}
        </span>
      </div>
    </div>
  </form>
</template>
