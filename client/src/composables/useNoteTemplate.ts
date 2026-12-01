import { useToast } from "@nuxt/ui/composables";
import { computed, onMounted, ref, shallowRef, type Ref } from "vue";

import { api } from "../lib/api";
import { t } from "../lib/i18n";
import {
  BUILTIN_TEMPLATES,
  fromTemplate,
  TEMPLATE_TAG,
  type TemplateFields,
  type TemplateSource,
} from "../lib/templates";
import type { NoteListItem } from "../lib/types";
import { useAuth } from "./useAuth";
import { useConfirm } from "./useConfirm";

// The new-note page's template picker: blank (the default), the app's
// starters, and the owner's notes tagged `template` (a search for
// #template, as list_notes does it for an agent). Choosing one fills the
// form (lib/templates.ts); choosing another, or blank again, first takes
// back what the last one put there, keeping what was written over it. Work
// of the writer's own in the text is not replaced without asking.

/** One entry of the picker. `value` is "blank", "builtin:<id>" or "own:<id>". */
export interface TemplateOption {
  value: string;
  label: string;
  /** An own template's folder, shown beside it. */
  description?: string;
}

interface Form {
  title: Ref<string>;
  folder: Ref<string>;
  content: Ref<string>;
  tags: Ref<string[]>;
}

type Snapshot = Pick<TemplateFields, "title" | "folder" | "tags">;

export function useNoteTemplate(form: Form) {
  const { loggedIn } = useAuth();
  const { confirm } = useConfirm();
  const toast = useToast();

  const own = shallowRef<NoteListItem[]>([]);
  const chosen = ref("blank");
  const applying = ref(false);

  // The form as it was before the template in it, and what that template
  // put there: what tells a template's words from the writer's.
  let base: Snapshot | null = null;
  let filled: TemplateFields | null = null;

  async function loadOwn() {
    if (!loggedIn.value) return;
    const found: NoteListItem[] = [];
    try {
      for await (const line of api.listNotes({ search: `#${TEMPLATE_TAG}`, limit: 100 })) {
        if ("item" in line) found.push(line.item);
      }
    } catch {
      // Without them the starters are still there.
    }
    own.value = found.sort((a, b) => a.title.localeCompare(b.title));
  }
  onMounted(() => void loadOwn());

  const options = computed<TemplateOption[][]>(() => {
    const groups: TemplateOption[][] = [
      [{ value: "blank", label: t("templates.blank") }],
      BUILTIN_TEMPLATES.map((b) => ({ value: `builtin:${b.id}`, label: t(`templates.builtin.${b.id}.name`) })),
    ];
    if (own.value.length) {
      groups.push(
        own.value.map((note) => ({
          value: `own:${note.id}`,
          label: note.title,
          description: note.folder ?? undefined,
        })),
      );
    }
    return groups;
  });

  async function source(value: string): Promise<TemplateSource | null> {
    if (value.startsWith("builtin:")) {
      const builtin = BUILTIN_TEMPLATES.find((b) => `builtin:${b.id}` === value);
      if (!builtin) return null;
      // Read without placeholders: {{date}} is the template's, not the
      // catalogue's {date}.
      return {
        title: t(`templates.builtin.${builtin.id}.title`),
        content: t(`templates.builtin.${builtin.id}.content`),
        folder: null,
        tags: builtin.tags,
      };
    }
    if (value.startsWith("own:")) {
      const note = await api.getNote(value.slice("own:".length));
      return { title: note.title, content: note.content, folder: note.folder, tags: note.tags };
    }
    return null;
  }

  const current = (): Snapshot => ({ title: form.title.value, folder: form.folder.value, tags: [...form.tags.value] });

  /** The form without the last template's part; the writer's edits stay. */
  function withoutTemplate(): Snapshot {
    const now = current();
    if (!base || !filled) return now;
    const before = base;
    const put = filled;
    return {
      title: now.title === put.title ? before.title : now.title,
      folder: now.folder === put.folder ? before.folder : now.folder,
      tags: now.tags.filter((tag) => before.tags.includes(tag) || !put.tags.includes(tag)),
    };
  }

  /** Text in the editor that is the writer's, not a template's. */
  const written = () => !!form.content.value.trim() && form.content.value !== filled?.content;

  function fill(fields: TemplateFields) {
    form.title.value = fields.title;
    form.folder.value = fields.folder;
    form.tags.value = fields.tags;
    form.content.value = fields.content;
  }

  async function choose(value: string) {
    if (value === chosen.value || applying.value) return;
    if (
      written() &&
      !(await confirm({
        title: t("templates.replaceTitle"),
        description: t("templates.replaceDescription"),
        confirmLabel: t("templates.replace"),
      }))
    ) {
      return;
    }
    applying.value = true;
    try {
      const start = withoutTemplate();
      if (value === "blank") {
        fill({ ...start, content: "" });
        base = filled = null;
      } else {
        const found = await source(value);
        if (!found) return;
        const fields = fromTemplate(found, start, new Date());
        fill(fields);
        base = start;
        filled = fields;
      }
      chosen.value = value;
    } catch {
      toast.add({ title: t("templates.failed"), color: "error", icon: "i-lucide-circle-alert" });
    } finally {
      applying.value = false;
    }
  }

  /** The picker's v-model: reads the choice, and choosing applies it. */
  const selected = computed({
    get: () => chosen.value,
    set: (value: string) => void choose(value),
  });

  return { options, chosen, selected, applying, choose };
}
