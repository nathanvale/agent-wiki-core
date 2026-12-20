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
  "core-plugins.json",
  "templates.json",
  "types.json",
];

export const expectedObsidianIgnoredFilesOracle: readonly string[] = [
  "workspace.json",
  "workspaces.json",
  "workspace-mobile.json",
  "graph.json",
  "bookmarks.json",
  "appearance.json",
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
