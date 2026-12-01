import { ref } from "vue";

// Whether the quick switcher is open: one palette for the whole app, opened
// by Ctrl/⌘ K (App.vue), Ctrl/⌘ O (which the editor's text leaves free), and
// the header's search button.
const open = ref(false);

export function useQuickSwitcher() {
  return {
    open,
    show: () => {
      open.value = true;
    },
    toggle: () => {
      open.value = !open.value;
    },
  };
}
