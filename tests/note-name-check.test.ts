import { describe, expect, test } from "bun:test";
import { checkNote, readFamilyTable } from "agent-wiki-core/family";
import type { Check } from "agent-wiki-core/family";
import { parseNote } from "agent-wiki-core/notes";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runCoreCli,
} from "./support/family-wiki.ts";
import {
  checkSummary,
  makeNote,
  noteNameTable,
} from "./support/note-name-fixture.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const twoCheckSummaryRunsTimeout = testTimeoutForCommands(2);
const threeCheckSummaryRunsTimeout = testTimeoutForCommands(3);

describe("note-name check (spec AC-02)", () => {
  test(
    "name-mismatch checks file name against title header or first heading and respects noteNames",
    () => {
      const notes = {
        "wiki/projects/wrong-name.md": makeNote({
          title: "Alpha Plan",
          heading: "Different Heading",
        }),
        "wiki/projects/alpha-plan.md": makeNote({
          title: "Alpha Plan",
          heading: "Different Heading",
        }),
        "wiki/projects/from-heading.md": makeNote({
          heading: "From **Heading** &amp; More",
        }),
        "wiki/projects/from-heading-more.md": makeNote({
          heading: "From **Heading** &amp; More",
        }),
      };

      expect(checkSummary(noteNameTable, notes)).toEqual([
        "wiki/projects/from-heading.md|note-name|name-mismatch",
        "wiki/projects/wrong-name.md|note-name|name-mismatch",
      ]);

      expect(
        checkSummary({ ...noteNameTable, noteNames: "any" }, notes),
      ).toEqual([]);
    },
    twoCheckSummaryRunsTimeout,
  );

  test("dated-title accepts both <note-name>.md and <created>-<note-name>.md, and rejects mismatched dates or missing created", () => {
    const notes = {
      "wiki/meetings/2026-01-05-weekly-sync.md": makeNote({
        family: "meeting",
        heading: "Weekly Sync",
        created: "2026-01-05",
        sectionName: "Notes",
      }),
      "wiki/meetings/weekly-sync-undated.md": makeNote({
        family: "meeting",
        heading: "Weekly Sync Undated",
        created: "2026-01-05",
        sectionName: "Notes",
      }),
      "wiki/meetings/2026-01-06-wrong-date.md": makeNote({
        family: "meeting",
        heading: "Wrong Date",
        created: "2026-01-05",
        sectionName: "Notes",
      }),
      "wiki/meetings/2026-01-05-no-created.md": makeNote({
        family: "meeting",
        heading: "No Created",
        created: null,
        sectionName: "Notes",
      }),
      "wiki/projects/2026-01-05-project-dated.md": makeNote({
        family: "project",
        heading: "Project Dated",
        created: "2026-01-05",
      }),
    };

    expect(
      checkSummary({ ...noteNameTable, createdRequired: false }, notes),
    ).toEqual([
      "wiki/meetings/2026-01-05-no-created.md|note-name|name-mismatch",
      "wiki/meetings/2026-01-06-wrong-date.md|note-name|name-mismatch",
      "wiki/projects/2026-01-05-project-dated.md|note-name|name-mismatch",
    ]);
  });

  test(
    "note-in-subfolder is a hard rule in family, reserved and family-free folders, never in the unfiled folder",
    () => {
      const notes = {
        "wiki/projects/sub/nested-project.md": makeNote({
          family: "project",
          heading: "Nested Project",
        }),
        "wiki/areas/2026/nested-area.md": makeNote({
          family: "area",
          heading: "Nested Area",
          sectionBody: null,
        }),
        "wiki/archive/2024/nested-archive.md": makeNote({
          family: null,
          heading: "Nested Archive",
          sectionBody: null,
        }),
        "wiki/inbox/2026/nested-draft.md": "# Rough Draft\n",
      };

      const relaxedTable = {
        ...noteNameTable,
        familyHeader: "from-folder",
        undeclaredFolders: "family-free",
        baseTag: null,
        discoveryTags: null,
        tagLimit: null,
        summaryRequired: false,
        summaryMaxLength: null,
        createdRequired: false,
        noteNames: "any",
        uniqueNoteNames: false,
      };

      expect(checkSummary(noteNameTable, notes)).toEqual([
        "wiki/archive/2024/nested-archive.md|note-name|note-in-subfolder",
        "wiki/areas/2026/nested-area.md|note-name|note-in-subfolder",
        "wiki/projects/sub/nested-project.md|note-name|note-in-subfolder",
      ]);

      expect(checkSummary(relaxedTable, notes)).toEqual([
        "wiki/archive/2024/nested-archive.md|note-name|note-in-subfolder",
        "wiki/areas/2026/nested-area.md|note-name|note-in-subfolder",
        "wiki/projects/sub/nested-project.md|note-name|note-in-subfolder",
      ]);
    },
    twoCheckSummaryRunsTimeout,
  );

  test(
    "shared-note-name respects uniqueNoteNames except on a replaced_by target",
    () => {
      const plainDuplicate = {
        "wiki/projects/alpha.md": makeNote({
          family: "project",
          heading: "Alpha",
        }),
        "wiki/archive/alpha.md": makeNote({
          family: null,
          heading: "Alpha",
          sectionBody: null,
        }),
        "wiki/inbox/alpha.md": "# Alpha\n",
      };

      expect(
        checkSummary(
          { ...noteNameTable, uniqueNoteNames: true },
          plainDuplicate,
        ),
      ).toEqual(["wiki/archive/alpha.md|note-name|shared-note-name"]);

      expect(
        checkSummary(
          { ...noteNameTable, uniqueNoteNames: false },
          plainDuplicate,
        ),
      ).toEqual([]);

      const targetedDuplicate = {
        ...plainDuplicate,
        "wiki/research/old-alpha.md": makeNote({
          family: "research",
          heading: "Old Alpha",
          created: "2026-01-01",
          replacedBy: "alpha.md",
          sectionName: "Findings",
        }),
      };

      expect(
        checkSummary(
          { ...noteNameTable, uniqueNoteNames: false },
          targetedDuplicate,
        ),
      ).toEqual([
        "wiki/archive/alpha.md|note-name|shared-note-name",
        "wiki/research/old-alpha.md|note-name|replaced-by-unresolved",
      ]);
    },
    threeCheckSummaryRunsTimeout,
  );

  test("a two-note collision reports one shared-note-name finding on the first path in sort order naming every path in the group", () => {
    const wiki = familyWikiFixture({
      table: { ...noteNameTable, uniqueNoteNames: true },
      notes: {
        "wiki/projects/alpha.md": makeNote({
          family: "project",
          heading: "Alpha",
        }),
        "wiki/archive/alpha.md": makeNote({
          family: null,
          heading: "Alpha",
          sectionBody: null,
        }),
      },
    });
    const run = readFamilyCheckRun(
      runCoreCli(["family", "check", "--wiki", wiki]),
    );
    expect(run.exitCode, run.message).toBe(0);
    expect(run.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(run.findings).toEqual([
      {
        path: "wiki/archive/alpha.md",
        check: "note-name",
        kind: "shared-note-name",
        detail:
          "shared note name alpha.md: wiki/archive/alpha.md, wiki/projects/alpha.md",
      },
    ]);
  });

  test("replaced_by resolves against any filed note including a research note pointing at a later project note", () => {
    const resolvedNotes = {
      "wiki/research/early-study.md": makeNote({
        family: "research",
        heading: "Early Study",
        created: "2026-01-01",
        replacedBy: "later-project.md",
        sectionName: "Findings",
      }),
      "wiki/projects/later-project.md": makeNote({
        family: "project",
        heading: "Later Project",
        created: "2026-02-01",
      }),
      "wiki/research/same-day-study.md": makeNote({
        family: "research",
        heading: "Same Day Study",
        created: "2026-02-01",
        replacedBy: "later-project.md",
        sectionName: "Findings",
      }),
    };

    expect(checkSummary(noteNameTable, resolvedNotes)).toEqual([]);
  });

  test(
    "replaced-by-unresolved fires on missing, earlier, self or unfiled target, and pair without created still reports when createdRequired is false",
    () => {
      const unresolvedNotes = {
        "wiki/research/missing-target.md": makeNote({
          family: "research",
          heading: "Missing Target",
          created: "2026-02-01",
          replacedBy: "does-not-exist.md",
          sectionName: "Findings",
        }),
        "wiki/research/earlier-target.md": makeNote({
          family: "research",
          heading: "Earlier Target",
          created: "2026-02-01",
          replacedBy: "older-project.md",
          sectionName: "Findings",
        }),
        "wiki/projects/older-project.md": makeNote({
          family: "project",
          heading: "Older Project",
          created: "2026-01-01",
        }),
        "wiki/research/self-target.md": makeNote({
          family: "research",
          heading: "Self Target",
          created: "2026-02-01",
          replacedBy: "self-target.md",
          sectionName: "Findings",
        }),
        "wiki/research/unfiled-target.md": makeNote({
          family: "research",
          heading: "Unfiled Target",
          created: "2026-01-01",
          replacedBy: "draft.md",
          sectionName: "Findings",
        }),
        "wiki/inbox/draft.md": "# Draft\n",
      };

      expect(checkSummary(noteNameTable, unresolvedNotes)).toEqual([
        "wiki/research/earlier-target.md|note-name|replaced-by-unresolved",
        "wiki/research/missing-target.md|note-name|replaced-by-unresolved",
        "wiki/research/self-target.md|note-name|replaced-by-unresolved",
        "wiki/research/unfiled-target.md|note-name|replaced-by-unresolved",
      ]);

      const pairWithoutCreated = {
        "wiki/research/no-date-source.md": makeNote({
          family: "research",
          heading: "No Date Source",
          created: null,
          replacedBy: "no-date-target.md",
          sectionName: "Findings",
        }),
        "wiki/projects/no-date-target.md": makeNote({
          family: "project",
          heading: "No Date Target",
          created: null,
        }),
      };

      expect(
        checkSummary(
          { ...noteNameTable, createdRequired: false },
          pairWithoutCreated,
        ),
      ).toEqual([
        "wiki/projects/no-date-target.md|note-name|created-missing",
        "wiki/research/no-date-source.md|note-name|created-missing",
        "wiki/research/no-date-source.md|note-name|replaced-by-unresolved",
      ]);
    },
    twoCheckSummaryRunsTimeout,
  );

  test("checkNote includes note-name findings alongside base-fields and heading-rule", () => {
    const loaded = readFamilyTable(familyWikiFixture({ table: noteNameTable }));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const note = parseNote(
      "wiki/projects/sub/wrong-name.md",
      makeNote({ heading: "Alpha Plan", created: null }),
    );
    const findings = checkNote(note, loaded.table);
    const checks: Check[] = findings.map((item) => item.check);
    expect(checks).toEqual(["base-fields", "note-name", "note-name"]);
    expect(findings.map((item) => `${item.check}|${item.kind}`)).toEqual([
      "base-fields|created-missing",
      "note-name|note-in-subfolder",
      "note-name|name-mismatch",
    ]);
  });
});
