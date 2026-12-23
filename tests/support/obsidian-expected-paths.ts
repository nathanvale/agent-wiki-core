import { compareCodeUnits } from "./files.ts";

type ExpectedSavedViewSpec = {
  readonly savedViewPath: string;
  readonly viewName: string;
  readonly expectedPaths: readonly string[];
};

type ResearchNoteOracle = {
  readonly path: string;
  readonly created: string;
  readonly variant: string;
  readonly replacedBy: string | null;
};

export const fixtureProjectPathsOracle: readonly string[] = [
  "wiki/projects/closed-project.md",
  "wiki/projects/sample-project.md",
  "wiki/projects/seed-project.md",
];

export const fixtureResearchNotesOracle: readonly ResearchNoteOracle[] = [
  {
    path: "wiki/research/r1.md",
    created: "2026-10-12",
    variant: "engineering",
    replacedBy: null,
  },
  {
    path: "wiki/research/r2.md",
    created: "2026-10-20",
    variant: "holiday",
    replacedBy: null,
  },
  {
    path: "wiki/research/r3.md",
    created: "2026-11-02",
    variant: "product",
    replacedBy: "r4.md",
  },
  {
    path: "wiki/research/r4.md",
    created: "2026-11-14",
    variant: "product",
    replacedBy: null,
  },
  {
    path: "wiki/research/replaced-research-earlier.md",
    created: "2025-08-15",
    variant: "holiday",
    replacedBy: "r2.md",
  },
  {
    path: "wiki/research/replaced-research-stale.md",
    created: "2024-06-15",
    variant: "product",
    replacedBy: "r4.md",
  },
];

function shiftIsoDays(isoDate: string, deltaDays: number): string {
  const utc = Date.parse(`${isoDate}T00:00:00.000Z`);
  const shifted = new Date(utc + deltaDays * 86_400_000);
  return shifted.toISOString().slice(0, 10);
}

function shiftIsoYears(isoDate: string, deltaYears: number): string {
  const [yearText = "0", monthText = "01", dayText = "01"] = isoDate.split("-");
  const shifted = new Date(
    Date.UTC(
      Number(yearText) + deltaYears,
      Number(monthText) - 1,
      Number(dayText),
    ),
  );
  return shifted.toISOString().slice(0, 10);
}

export function expectedSavedViewsOracle(
  todayIsoDate: string,
): readonly ExpectedSavedViewSpec[] {
  const sevenDaysAgo = shiftIsoDays(todayIsoDate, -7);
  const thirtyDaysAgo = shiftIsoDays(todayIsoDate, -30);
  const oneYearAgo = shiftIsoYears(todayIsoDate, -1);

  const researchPaths = (
    predicate: (note: ResearchNoteOracle) => boolean,
  ): readonly string[] =>
    fixtureResearchNotesOracle
      .filter(predicate)
      .map((note) => note.path)
      .toSorted(compareCodeUnits);

  return [
    {
      savedViewPath: "saved-views/projects.base",
      viewName: "Projects board",
      expectedPaths: [...fixtureProjectPathsOracle].toSorted(compareCodeUnits),
    },
    {
      savedViewPath: "saved-views/research-about-this.base",
      viewName: "Research about this note",
      expectedPaths: [],
    },
    {
      savedViewPath: "saved-views/research.base",
      viewName: "Recorded this week",
      expectedPaths: researchPaths((note) => note.created >= sevenDaysAgo),
    },
    {
      savedViewPath: "saved-views/research.base",
      viewName: "Current answers",
      expectedPaths: researchPaths((note) => note.replacedBy === null),
    },
    {
      savedViewPath: "saved-views/research.base",
      viewName: "Superseded",
      expectedPaths: researchPaths((note) => note.replacedBy !== null),
    },
    {
      savedViewPath: "saved-views/research.base",
      viewName: "Holiday research older than 30 days",
      expectedPaths: researchPaths(
        (note) =>
          note.variant === "holiday" &&
          note.created < thirtyDaysAgo &&
          note.replacedBy === null,
      ),
    },
    {
      savedViewPath: "saved-views/research.base",
      viewName: "Product research older than a year",
      expectedPaths: researchPaths(
        (note) =>
          note.variant === "product" &&
          note.created < oneYearAgo &&
          note.replacedBy === null,
      ),
    },
    {
      savedViewPath: "saved-views/research.base",
      viewName: "Personal content",
      expectedPaths: researchPaths(
        (note) => note.variant === "personal" || note.variant === "holiday",
      ),
    },
    {
      savedViewPath: "saved-views/research.base",
      viewName: "By month",
      expectedPaths: researchPaths(() => true),
    },
    {
      savedViewPath: "saved-views/research.base",
      viewName: "By variant",
      expectedPaths: researchPaths(() => true),
    },
  ];
}
