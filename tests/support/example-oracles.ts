export const expectedExampleFamiliesOracle: readonly string[] = [
  "me",
  "organization",
  "person",
  "pet",
  "place",
  "product",
  "project",
  "reference",
  "system",
  "research",
];

export const expectedResearchVariantsOracle: readonly string[] = [
  "engineering",
  "holiday",
  "product",
  "personal",
];
export const minimumObsidianVersionOracle = "1.15.0";

export const expectedObsidianFilesOracle: readonly string[] = [
  "app.json",
  "appearance.json",
  "core-plugins.json",
  "snippets/hide-non-wiki-folders.css",
  "templates.json",
  "types.json",
];

export const expectedObsidianIgnoredFilesOracle: readonly string[] = [
  "workspace.json",
  "workspaces.json",
  "workspace-mobile.json",
  "graph.json",
  "bookmarks.json",
];

export const expectedAppSettingsOracle = {
  useMarkdownLinks: true,
  newLinkFormat: "relative",
  alwaysUpdateLinks: true,
  attachmentFolderPath: "./attachments",
  newFileLocation: "folder",
  newFileFolderPath: "wiki/inbox",
  userIgnoreFilters: [
    "node_modules/",
    "src/",
    "tests/",
    "scripts/",
    "config/",
    "coverage/",
    "dist/",
  ],
  propertiesInDocument: "visible",
};

export const expectedCorePluginsOracle = {
  "file-explorer": true,
  "global-search": true,
  switcher: true,
  backlink: true,
  "outgoing-link": true,
  "tag-pane": true,
  properties: true,
  "page-preview": true,
  templates: true,
  bases: true,
  outline: true,
  "command-palette": true,
  bookmarks: true,
  "file-recovery": true,
  "daily-notes": false,
  sync: false,
  publish: false,
  graph: true,
  canvas: true,
  footnotes: false,
  "note-composer": true,
  "slash-command": false,
  "editor-status": true,
  "zk-prefixer": false,
  "random-note": false,
  "word-count": true,
  slides: false,
  "audio-recorder": false,
  workspaces: false,
  webviewer: false,
};

export const expectedTemplatesSettingsOracle = {
  folder: "templates",
  dateFormat: "YYYY-MM-DD",
};

export const expectedObsidianNoTrailingNewlineFilesOracle: readonly string[] = [
  "app.json",
  "appearance.json",
  "core-plugins.json",
];

export const expectedResearchViewNamesOracle: readonly string[] = [
  "Recorded this week",
  "Current answers",
  "Superseded",
  "Holiday research older than 30 days",
  "Product research older than a year",
  "Personal content",
  "By month",
  "By variant",
];

export const expectedAboutThisViewNamesOracle: readonly string[] = [
  "Research about this note",
];

export const expectedProjectsViewNamesOracle: readonly string[] = [
  "Projects board",
];

export const expectedSavedViewFilesOracle: readonly string[] = [
  "projects.base",
  "research-about-this.base",
  "research.base",
];

export type ExpectedFindingOracle = {
  readonly kind: string;
  readonly check: string;
};

export const expectedSavedViewNewNoteBaseFindingKindsOracle: readonly string[] =
  ["base-tag-missing", "created-missing", "family-missing", "summary-missing"];

export const expectedSavedViewNewNoteFindingsOracle: readonly ExpectedFindingOracle[] =
  [
    { kind: "base-tag-missing", check: "base-fields" },
    { kind: "created-missing", check: "base-fields" },
    { kind: "family-missing", check: "base-fields" },
    { kind: "required-section-empty", check: "heading-rule" },
    { kind: "required-section-empty", check: "heading-rule" },
    { kind: "required-section-empty", check: "heading-rule" },
    { kind: "required-section-empty", check: "heading-rule" },
    { kind: "summary-missing", check: "base-fields" },
    { kind: "variant-missing", check: "variant" },
  ];
