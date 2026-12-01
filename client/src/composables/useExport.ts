import { api } from "../lib/api";
import { download, markdownFileName, noteMarkdown, saveText, type ExportedNote } from "../lib/export";

// Taking notes out of the app: one note as a Markdown file (the version being
// read), the page as a document through the browser's print dialog — "Save
// as PDF" there; main.css has the print stylesheet — and a folder or the
// whole vault as a zip the server writes (GET /api/export).
export function useExport() {
  return {
    downloadNote: (note: ExportedNote) => saveText(markdownFileName(note), noteMarkdown(note)),
    print: () => window.print(),
    exportFolder: (folder: string) => download(api.exportUrl(folder)),
    exportAll: () => download(api.exportUrl()),
  };
}
