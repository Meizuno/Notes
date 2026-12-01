// English: the catalogue the others are checked against. uk.ts and cs.ts are
// typed as `Messages`, so a key missing there, or one only there, is a type
// error; lib/__tests__/i18n.test.ts checks placeholders and plural forms.

/**
 * A counted noun, one string per plural form. Which forms a language has is
 * a fact about it, not a shape the catalogues can share — English has two,
 * Ukrainian and Czech four — so only `one` and `other` are required and Intl
 * picks among whichever are there. `{n}` is the number.
 */
export interface Plural {
  one: string;
  few?: string;
  many?: string;
  other: string;
}

const en = {
  language: {
    label: "Language",
  },
  palette: {
    title: "Colours",
    classic: { label: "Classic", hint: "As the app first was: white cards, a bright violet, colourful charts and code." },
    calm: { label: "Recommended", hint: "Warm paper, a muted violet and quiet accents, made for long reading." },
    quiet: { label: "Quietest", hint: "Almost no colour: links in the text's own colour, outlined tags, charts in shades of one hue." },
  },
  // A language as a sentence says it: "not in Ukrainian yet".
  languageIn: {
    en: "in English",
    uk: "in Ukrainian",
    cs: "in Czech",
  },
  header: {
    toggleNavigation: "Toggle navigation",
    newNote: "New note",
    accountMenu: "Account menu",
    apiTokens: "API tokens",
    logOut: "Log out",
    logIn: "Log in",
  },
  nav: {
    label: "Notes",
    description: "Search and browse the vault",
    inspiredBy: "Inspired by",
  },
  signIn: {
    notAllowedTitle: "Not allowed",
    notAllowed: "This e-mail is not allowed here.",
    failedTitle: "Sign-in failed",
    tryAgain: "Please try again.",
  },
  devSignIn: {
    title: "Dev sign-in",
    description: "Enabled on this server only: any allowed e-mail, no password.",
    failed: "Dev sign-in failed",
    email: "e-mail",
    submit: "Sign in",
  },
  search: {
    placeholder: "Search notes",
    clear: "Clear search",
    searching: "Searching…",
    found: { one: "{n} note", other: "{n} notes" } as Plural,
    nothing: "Nothing matches “{query}”.",
  },
  tree: {
    collapseAll: "Collapse all folders",
    empty: "No notes yet",
    createFirst: "Create your first note",
  },
  home: {
    title: "Graph",
    hint: "drag to pan, scroll to zoom, click a note",
    notes: { one: "{n} note", other: "{n} notes" } as Plural,
    // "{notes} in {folders}": the folders as the sentence wants them, which
    // in Ukrainian and Czech is a case of their own.
    inFolders: { one: "{notes} in {n} folder", other: "{notes} in {n} folders" } as Plural,
    description: "A self-hosted notes vault — browse a force-directed graph or a folder tree of every public note.",
    shortDescription: "A self-hosted notes vault.",
  },
  graph: {
    folders: "Folders",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    fit: "Fit the graph",
  },
  notFound: {
    title: "Page not found",
    back: "Back to the graph",
  },
  note: {
    notFound: "Note not found.",
    notFoundHint: "It may have been deleted, or it is not shared with you.",
    folder: "Folder",
    copyLink: "Copy link",
    edit: "Edit note",
    delete: "Delete note",
    linkCopied: "Link copied",
    copyFailed: "Copy failed",
    clipboardUnavailable: "Clipboard unavailable",
    sharedLink: "Shared link",
    updated: "Updated {date}",
    empty: "No content yet.",
    deleteTitle: "Delete note?",
    deleteDescription: "This note will be removed. This cannot be undone.",
    versions: "Language versions",
    original: "original",
    notTranslated: "This note is not {language} yet — here it is as written, {original}.",
    translate: "Translate",
    deleteVersionTitle: "Delete the version {language}?",
    deleteVersionDescription: "The note itself and its other versions stay.",
  },
  // The outline of a long note, beside it or in a menu at its top.
  toc: {
    title: "On this page",
  },
  // The list under a note of the notes that link to it.
  backlinks: {
    title: "Linked from",
    count: { one: "{n} note", other: "{n} notes" } as Plural,
  },
  visibility: {
    PRIVATE: { label: "Private", description: "Only you can read" },
    PROTECTED: { label: "Protected", description: "Any signed-in user can read" },
    PUBLIC: { label: "Public", description: "Anyone with the link can read" },
  },
  editor: {
    save: "Save",
    saveNote: "Save note",
    titleLabel: "Title",
    titlePlaceholder: "Untitled note",
    folderLabel: "Folder",
    folderPlaceholder: "Folder, e.g. Programming/Languages",
    descriptionLabel: "Description",
    descriptionPlaceholder: "Short description for previews (optional)",
    contentLabel: "Content",
    contentPlaceholder: "Write your note in markdown…",
    write: "Write",
    preview: "Preview",
    nothingToPreview: "Nothing to preview yet.",
    tidy: "Tidy the markdown",
    format: "Format",
    formatFailed: "Format failed",
    // After the ⌘ S keys: "⌘ S saves".
    saves: "saves",
    version: "Version {language}",
    fromOriginal: "This starts from the original — write the translation over it.",
    deleteVersion: "Delete this version",
    writtenIn: "Written in",
    sharedLink: "Shared link",
    tools: {
      heading: "Heading",
      bold: "Bold",
      italic: "Italic",
      strike: "Strikethrough",
      link: "Link",
      code: "Inline code",
      codeblock: "Code block",
      quote: "Quote",
      bullet: "Bulleted list",
      numbered: "Numbered list",
      task: "Checklist",
      chart: "Chart",
      diagram: "Diagram",
      image: "Image",
      footnote: "Footnote",
      callout: "Callout",
      math: "Formula",
      insert: "Insert",
    },
    // What a formatting button types when nothing is selected.
    sample: {
      bold: "bold text",
      italic: "italic text",
      strike: "struck text",
      code: "code",
      chartTitle: "Chart title",
      chartData: "Month, Series A, Series B\nJan, 3, 5\nFeb, 4, 2\nMar, 6, 4",
      // The statements of a new flowchart, under its "flowchart LR" line: the
      // node texts and link labels are words, the rest is Mermaid's syntax.
      diagram: "  A[Idea] --> B{Worth it?}\n  B -->|yes| C[Write it]\n  B -->|no| D[Let it go]",
      // A new footnote's text, at the end of the note; a new callout's.
      footnote: "Source",
      callout: "Worth knowing.",
    },
    // Images pasted, dropped or chosen with the Image button: uploaded, and
    // shown in the text by a placeholder until they are.
    image: {
      uploading: "Uploading {name}…",
      failed: "Couldn't upload {name}",
      tooLarge: "An image can be at most 10 MB.",
      unsupported: "Only PNG, JPEG, GIF, WebP and AVIF images can be added.",
      drop: "Drop images here to add them",
    },
  },
  tokens: {
    title: "API tokens",
    description:
      "For ai-chat and other tools: send a token as Authorization: Bearer <token> to /api/mcp or /api/prompts/notes.",
    newToken: "Your new token",
    copyNow: "Copy it now — it will not be shown again.",
    copy: "Copy",
    copied: "Copied",
    done: "Done",
    namePlaceholder: "Token name (e.g. ai-chat)",
    create: "Create",
    none: "No tokens yet.",
    revoke: "Revoke",
    createdUsed: "Created {created}, last used {used}",
    createdUnused: "Created {created}, never used",
    nameRequired: "Give the token a name.",
    failed: "That did not work.",
    unreachable: "The server could not be reached.",
    revokeTitle: "Revoke “{name}”?",
    revokeDescription: "Anything still using this token loses access at once. This cannot be undone.",
  },
  // What a chart in a note says (lib/chart-spec.ts, lib/chart.ts). The
  // settings and types a block is written with — type, title, stacked, unit;
  // line, bar… — are its syntax, and stay as they are.
  chart: {
    errors: {
      heading: "This chart can't be drawn",
      noType: "Say which chart to draw with a \"type:\" line: line, bar, area, pie or scatter.",
      unknownType: "Unknown chart type \"{type}\". Use line, bar, area, pie or scatter.",
      unknownSetting: "Line {line}: unknown setting \"{key}\". The settings are type, title, stacked and unit.",
      badStacked: "Line {line}: \"stacked\" is true or false, not \"{value}\".",
      noData: "There is no data. Add a header row naming the columns, then a row of values per line.",
      noRows: "The header row has no rows of values under it.",
      noSeries: "Line {line}: the header row needs a label column and at least one column of values.",
      unnamedColumn: "Line {line}: column {column} of the header row has no name.",
      badQuote: "Line {line}: a quoted cell is not closed, or has text after its closing quote.",
      rowLength: "Line {line} has {found} cells, but the header row has {expected}.",
      notNumber: "Line {line}: \"{value}\" is not a number.",
      tooManySeries: "A chart draws at most {max} series; this one has {count}.",
      tooManySlices: "A pie draws at most {max} slices; this one has {count}. A bar chart fits more.",
      negativeSlice: "Line {line}: a pie cannot draw a negative value (\"{value}\").",
      emptyPie: "A pie needs at least one value above zero.",
      drawFailed: "Something in this block kept it from being drawn.",
    },
    types: {
      line: "Line chart",
      bar: "Bar chart",
      area: "Area chart",
      pie: "Pie chart",
      scatter: "Scatter chart",
    },
    summary: "{type} of {series}",
    summaryBy: "{type} of {series} by {label}",
    data: "Data",
  },
  // What a diagram in a note says (lib/mermaid-spec.ts, lib/mermaid.ts). The
  // words a block is written with — flowchart, graph, sequenceDiagram,
  // subgraph, end, loop, Note… — are Mermaid's syntax, and stay as they are.
  diagram: {
    errors: {
      heading: "This diagram can't be drawn",
      empty: "There is nothing to draw. Start with \"flowchart TD\" or \"sequenceDiagram\" and add a line under it.",
      unknownType: "Line {line}: \"{word}\" is not a diagram type. Start the block with flowchart, graph or sequenceDiagram.",
      frontMatter: "Line {line}: the --- block at the top has no closing ---.",
      badDirection: "Line {line}: \"{value}\" is not a direction. Use TD, TB, BT, LR or RL.",
      unexpected: "Line {line}: unexpected \"{text}\".",
      unexpectedBracket: "Line {line}: unexpected \"{text}\". Text with brackets in it goes in double quotes: A[\"f(x)\"].",
      missingNode: "Line {line}: a node is missing after \"{text}\".",
      unclosedText: "Line {line}: the text of node \"{id}\" is not closed. Add \"{close}\".",
      unknownShape:
        "Line {line}: node \"{id}\" has a shape that is not drawn here: {shape}. Use [ ], ( ), ([ ]), [[ ]], [( )], (( )), {{ }}, { }, > ], [/ /] and the like.",
      unclosedQuote: "Line {line}: a quote is not closed.",
      unclosedLabel: "Line {line}: the link's text is not closed. Add \"|\" after it.",
      unclosedLink: "Line {line}: the link's text is not closed. End it with \"{close}\".",
      endWithoutSubgraph: "Line {line}: \"end\" has no subgraph to close.",
      unclosedSubgraph: "Line {line}: subgraph \"{name}\" is never closed. Add \"end\" after its last line.",
      badStatement: "Line {line}: write it as \"{example}\".",
      badMessage: "Line {line}: \"{text}\" is not a message, a note or a block. A message is written \"Alice->>Bob: Hello\".",
      badNote: "Line {line}: a note is written \"Note left of A: text\", \"Note right of A: text\" or \"Note over A,B: text\".",
      endWithoutBlock: "Line {line}: \"end\" has no block to close.",
      unclosedBlock: "Line {line}: \"{block}\" is never closed. Add \"end\" after its last line.",
      misplacedSection: "Line {line}: \"{word}\" belongs inside \"{block}\".",
      notActive: "Line {line}: \"{name}\" is not active, so it cannot be deactivated.",
      tooManyNodes: "This flowchart has {count} nodes; at most {max} are drawn.",
      tooManyLinks: "This flowchart has {count} links; at most {max} are drawn.",
      tooManyMessages: "This sequence diagram has more than {max} messages, the most that are drawn.",
      drawFailed: "Something in this block kept it from being drawn.",
    },
    unsupported: {
      heading: "This kind of diagram is not drawn yet",
      text: "\"{type}\" diagrams are not supported yet. The ones drawn are {types}.",
    },
    summary: {
      flowchart: "Flowchart: {nodes}, {links}",
      sequence: "Sequence diagram between {participants}, {messages}",
    },
    nodes: { one: "{n} node", other: "{n} nodes" } as Plural,
    links: { one: "{n} link", other: "{n} links" } as Plural,
    messages: { one: "{n} message", other: "{n} messages" } as Plural,
    textVersion: "Text version",
  },
  tags: {
    label: "Tags",
    placeholder: "Add tags…",
    heading: "Tags",
    // A tag's chip: it searches for the notes carrying it.
    show: "Notes tagged #{tag}",
  },
  status: {
    label: "Status",
    none: "No status",
    draft: "Draft",
    ready: "Ready",
    archived: "Archived",
  },
  related: {
    heading: "Related notes",
    hint: "Sharing a tag with this one",
  },
  confirm: {
    cancel: "Cancel",
    delete: "Delete",
  },
  code: {
    copy: "Copy code",
    copied: "Copied",
  },
  // A note's history (NoteHistory.vue): how a version read before each
  // change, compared with now, and put back.
  history: {
    open: "History",
    title: "History",
    description: "How this note read before each change, newest first.",
    descriptionVersion: "How the version {language} read before each change, newest first.",
    empty: "No earlier versions yet. Every change keeps here how the note read before it.",
    failed: "The history could not be loaded.",
    notAllowed: "Only whoever may edit this note can see its history.",
    retry: "Try again",
    you: "you",
    someone: "Someone",
    changedBy: "Changed by {who}",
    tokenTitle: "Changed through the API token “{token}”",
    size: { one: "{n} character", other: "{n} characters" } as Plural,
    pick: "Pick a version to compare it with the note as it is now.",
    detail: "As it read before the change on {when}",
    legendOld: "This version",
    legendNow: "Now",
    same: "The text is the same as now.",
    unchanged: { one: "{n} unchanged line", other: "{n} unchanged lines" } as Plural,
    fields: {
      title: "Title",
      description: "Description",
      folder: "Folder",
      tags: "Tags",
      status: "Status",
      visibility: "Visibility",
    },
    none: "none",
    notRestored: "stays as it is",
    restore: "Restore",
    restoreTitle: "Restore this version?",
    restoreDescription:
      "The note goes back to how it read before the change on {when}. What it says now is kept in its history, so this can be undone. Who may read it stays as it is.",
    restored: "Version restored",
    restoreFailed: "It could not be restored",
    back: "All versions",
  },
  // The `[[` list in the editor: a note to link to, found by its title.
  linkSuggest: {
    label: "Notes to link to",
    headingsIn: "Headings in “{title}”",
    loading: "Loading…",
    noMatch: "No note has a title like that.",
    noHeadings: "No heading matches.",
    move: "move",
    link: "insert the link",
    close: "close",
  },
  // The quick switcher (Ctrl/⌘ K): notes, their text, and the app's actions.
  switcher: {
    open: "Search and commands",
    title: "Quick switcher",
    description: "Go to a note, or do something.",
    placeholder: "Go to a note, or type a command…",
    recent: "Recently opened",
    notes: "Notes",
    content: "In the text",
    actions: "Actions",
    newNote: "New note",
    home: "Go to the graph",
    theme: "Theme",
    darkTheme: "Switch to the dark theme",
    lightTheme: "Switch to the light theme",
    empty: "Nothing found.",
    move: "move",
    choose: "open",
    close: "close",
  },
  // What a new note starts from. A starter's title and text are filled in
  // when it is used: {{date}}, {{time}} and {{title}} stay as they are here,
  // in every language.
  templates: {
    label: "Template",
    search: "Find a template…",
    blank: "Blank",
    replaceTitle: "Replace what you wrote?",
    replaceDescription: "The template's text takes the place of the text in the editor.",
    replace: "Replace",
    failed: "That template could not be opened.",
    builtin: {
      meeting: {
        name: "Meeting notes",
        title: "Meeting {{date}}",
        content: "**When:** {{date}} {{time}}\n**Who:** \n\n## Agenda\n\n1. \n\n## Notes\n\n## Decisions\n\n- \n\n## Action items\n\n- [ ] \n",
      },
      decision: {
        name: "Decision record (ADR)",
        title: "",
        content: "**Status:** proposed · **Date:** {{date}}\n\n## Context\n\nWhat is the situation, and what forces are at play?\n\n## Decision\n\nWhat we will do, said plainly.\n\n## Consequences\n\nWhat becomes easier, what becomes harder, and what we will watch.\n\n## Alternatives considered\n\n- \n",
      },
      howto: {
        name: "How-to",
        title: "",
        content: "What this gets done, in a sentence.\n\n## Before you start\n\n- \n\n## Steps\n\n1. \n2. \n3. \n\n## Check that it worked\n\n## If something goes wrong\n\n- \n",
      },
      daily: {
        name: "Daily log",
        title: "Log {{date}}",
        content: "## Done\n\n- \n\n## Doing\n\n- [ ] \n\n## Blocked by\n\n- \n\n## Learned\n\n- \n",
      },
      reading: {
        name: "Reading notes",
        title: "",
        content: "**Source:** \n**Author:** \n**Read:** {{date}}\n\n## In a paragraph\n\n## Key ideas\n\n- \n\n## Quotes\n\n> \n\n## What I will do with it\n\n- \n",
      },
    },
  },
  // The small graph under a note: the notes it links to and from.
  localGraph: {
    title: "Graph",
    count: { one: "{n} note", other: "{n} notes" } as Plural,
  },
  // Taking notes out: one as a file, the page on paper, a folder as a zip.
  export: {
    menu: "More actions",
    markdown: "Download as Markdown",
    print: "Print / PDF",
    folder: "Export folder",
    all: "Export all notes",
  },
  // The list of a note's footnotes at its end (lib/footnotes.ts), and the
  // words a screen reader says for a reference and its way back.
  footnotes: {
    title: "Footnotes",
    ref: "Footnote {n}",
    back: "Back to reference {n}",
  },
  // A callout's title when it has none of its own (lib/callouts.ts). The
  // markers it is written with — [!NOTE], [!TIP]… — are its syntax.
  callout: {
    note: "Note",
    tip: "Tip",
    important: "Important",
    warning: "Warning",
    caution: "Caution",
  },
  math: {
    error: "This formula can't be read",
  },
};

export default en;

type Catalogue<T> = {
  [K in keyof T]: T[K] extends string ? string : T[K] extends Plural ? Plural : Catalogue<T[K]>;
};

/** The shape every catalogue has: en's keys, any words. */
export type Messages = Catalogue<typeof en>;
