import { describe, expect, test } from "bun:test";
import { basename } from "node:path";
import { readFamilyTable } from "agent-wiki-core/family";
import {
  checkNoteNameBytes,
  expectedNotePath,
  firstHeading,
  noteNameByteLimit,
  noteNameFromTitle,
  noteTitle,
} from "agent-wiki-core/note-name";
import { parseNote } from "agent-wiki-core/notes";
import { savedNameFor } from "../src/shared/note-surface.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  checkSummary,
  makeNote,
  noteNameTable,
} from "./support/note-name-fixture.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const thirteenNoteNameAgreementCasesTimeout = testTimeoutForCommands(13);

describe("agent-wiki-core/note-name helpers", () => {
  test("firstHeading, noteTitle and noteNameFromTitle decode entities and strip inline markup", () => {
    const markdown = [
      "---",
      "family: project",
      "---",
      "",
      "```md",
      "# Ignored Code Heading",
      "```",
      "",
      "# **Ada** &amp; [Charles](charles.md)&#39;s `Engine`",
      "",
      "## Purpose",
    ].join("\n");

    expect(firstHeading(markdown)).toBe("Ada & Charles's Engine");
    expect(noteTitle(parseNote("wiki/projects/ada.md", markdown))).toBe(
      "Ada & Charles's Engine",
    );
    expect(
      noteTitle(
        parseNote(
          "wiki/projects/ada.md",
          '---\ntitle: "Header Title"\n---\n\n# Body Heading\n',
        ),
      ),
    ).toBe("Header Title");
    expect(noteNameFromTitle("Ada & Charles's Engine")).toBe(
      "ada-charles-s-engine",
    );
    expect(noteNameFromTitle("Café — 2026 Plan!")).toBe("cafe-2026-plan");
  });

  test("noteNameFromTitle turns straight and curly apostrophes into hyphens", () => {
    expect(noteNameFromTitle("Anne-Marie O'Connor")).toBe(
      "anne-marie-o-connor",
    );
    expect(noteNameFromTitle("Anne-Marie O\u2019Connor")).toBe(
      "anne-marie-o-connor",
    );
  });

  test("firstHeading skips a multi-line HTML comment before the first heading", () => {
    const markdown = [
      "---",
      "family: project",
      "---",
      "",
      "<!--",
      "# Hidden",
      "-->",
      "",
      "# Real",
      "",
      "## Purpose",
    ].join("\n");

    expect(firstHeading(markdown)).toBe("Real");
  });

  test("firstHeading strips closed and unclosed HTML comments containing h1 tags", () => {
    expect(firstHeading("<!--\n<h1>Hidden</h1>\n")).toBeNull();
    expect(firstHeading("<!--\n<h1>Hidden</h1>\n-->\n\n# Real")).toBe("Real");
  });

  test("firstHeading strips XML processing instructions before the first heading", () => {
    expect(firstHeading("<?pi\n<h1>Hidden</h1>\n?>\n\n# Real")).toBe("Real");
  });

  test("firstHeading decodes entities without re-parsing rendered heading text as Markdown", () => {
    const heading = firstHeading("# A&#42;B&#42;C");
    expect(heading).toBe("A*B*C");
    expect(noteNameFromTitle(heading ?? "")).toBe("a-b-c");
  });

  test("expectedNotePath works before a note exists and preserves dated or undated form under dated-title", () => {
    const loaded = readFamilyTable(familyWikiFixture({ table: noteNameTable }));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(
      expectedNotePath(
        { family: "project", title: "Alpha Plan" },
        loaded.table,
      ),
    ).toBe("wiki/projects/alpha-plan.md");

    expect(
      expectedNotePath(
        {
          family: "meeting",
          title: "Weekly Sync",
          created: "2026-01-05",
        },
        loaded.table,
      ),
    ).toBe("wiki/meetings/2026-01-05-weekly-sync.md");

    expect(
      expectedNotePath(
        {
          family: "meeting",
          title: "Weekly Sync",
          currentPath: "wiki/meetings/2026-01-05-weekly-sync.md",
          created: "2026-01-05",
        },
        loaded.table,
      ),
    ).toBe("wiki/meetings/2026-01-05-weekly-sync.md");

    expect(
      expectedNotePath(
        {
          family: "meeting",
          title: "Weekly Sync",
          currentPath: "wiki/meetings/weekly-sync.md",
          created: "2026-01-05",
        },
        loaded.table,
      ),
    ).toBe("wiki/meetings/weekly-sync.md");

    expect(
      expectedNotePath(
        {
          family: "project",
          title: "Nested Plan",
          currentPath: "wiki/projects/sub/nested-plan.md",
        },
        loaded.table,
      ),
    ).toBe("wiki/projects/nested-plan.md");
  });

  test(
    "expectedNotePath agrees with family check across plain and dated titles, noteNames values and folder kinds",
    () => {
      const cases: readonly {
        readonly label: string;
        readonly tableOverrides?: Record<string, unknown>;
        readonly input: {
          readonly family: string | null;
          readonly title: string;
          readonly currentPath?: string | null;
          readonly created?: string | null;
        };
        readonly sectionName?: string;
        readonly sectionBody?: string | null;
        readonly expectedPath: string;
        readonly expectedFindings?: readonly string[];
      }[] = [
        {
          label: "dated-title keeps single date when title starts with created",
          input: {
            family: "meeting",
            title: "2026-01-05 Weekly Sync",
            currentPath: "wiki/meetings/2026-01-05-weekly-sync.md",
            created: "2026-01-05",
          },
          sectionName: "Notes",
          expectedPath: "wiki/meetings/2026-01-05-weekly-sync.md",
        },
        {
          label: "dated-title new note does not double-date a dated title",
          input: {
            family: "meeting",
            title: "2026-01-05 Weekly Sync",
            created: "2026-01-05",
          },
          sectionName: "Notes",
          expectedPath: "wiki/meetings/2026-01-05-weekly-sync.md",
        },
        {
          label: "moving into a reserved family uses the table noteNames",
          input: {
            family: "area",
            title: "My Area",
            currentPath: "wiki/meetings/2026-01-05-my-area.md",
            created: "2026-01-05",
          },
          sectionBody: null,
          expectedPath: "wiki/areas/my-area.md",
        },
        {
          label: "plain title in a family folder with title noteNames",
          input: {
            family: "project",
            title: "Alpha Plan",
            created: "2026-01-05",
          },
          expectedPath: "wiki/projects/alpha-plan.md",
        },
        {
          label: "dated-title keeps dated currentPath for plain title",
          input: {
            family: "meeting",
            title: "Weekly Sync",
            currentPath: "wiki/meetings/2026-01-05-weekly-sync.md",
            created: "2026-01-05",
          },
          sectionName: "Notes",
          expectedPath: "wiki/meetings/2026-01-05-weekly-sync.md",
        },
        {
          label: "dated-title keeps undated currentPath for plain title",
          input: {
            family: "meeting",
            title: "Weekly Sync",
            currentPath: "wiki/meetings/weekly-sync.md",
            created: "2026-01-05",
          },
          sectionName: "Notes",
          expectedPath: "wiki/meetings/weekly-sync.md",
        },
        {
          label: "any noteNames preserves current file name in a family folder",
          tableOverrides: { noteNames: "any" },
          input: {
            family: "project",
            title: "Alpha Plan",
            currentPath: "wiki/projects/custom-name.md",
            created: "2026-01-05",
          },
          expectedPath: "wiki/projects/custom-name.md",
        },
        {
          label: "family-free folder flattens and uses title noteNames",
          input: {
            family: null,
            title: "Old Memo",
            currentPath: "wiki/archive/2024/old.md",
            created: "2026-01-05",
          },
          sectionBody: null,
          expectedPath: "wiki/archive/old-memo.md",
        },
        {
          label: "family-free folder respects table dated-title",
          tableOverrides: { noteNames: "dated-title" },
          input: {
            family: null,
            title: "Dated Memo",
            currentPath: "wiki/archive/2026-01-05-dated-memo.md",
            created: "2026-01-05",
          },
          sectionBody: null,
          expectedPath: "wiki/archive/2026-01-05-dated-memo.md",
        },
        {
          label: "archived record with family stays in family-free folder",
          input: {
            family: "project",
            title: "Old Project",
            currentPath: "wiki/archive/old-project.md",
            created: "2026-01-05",
          },
          expectedPath: "wiki/archive/old-project.md",
        },
        {
          label:
            "archived record in subfolder flattens inside family-free folder",
          input: {
            family: "project",
            title: "Old Project",
            currentPath: "wiki/archive/2024/old-project.md",
            created: "2026-01-05",
          },
          expectedPath: "wiki/archive/old-project.md",
        },
        {
          label:
            "undeclared family in a family folder uses the folder family noteNames",
          tableOverrides: {
            noteNames: "dated-title",
            families: noteNameTable.families.map((entry) =>
              entry.family === "project"
                ? { ...entry, noteNames: "title" }
                : entry,
            ),
          },
          input: {
            family: "unknown",
            title: "Alpha Plan",
            currentPath: "wiki/projects/2026-01-05-old.md",
            created: "2026-01-05",
          },
          expectedPath: "wiki/projects/alpha-plan.md",
          expectedFindings: [
            "wiki/projects/alpha-plan.md|base-fields|family-not-defined",
          ],
        },
        {
          label: "dated-title with created null plans undated name",
          tableOverrides: { createdRequired: false },
          input: {
            family: "meeting",
            title: "Weekly Sync",
            created: null,
          },
          sectionName: "Notes",
          expectedPath: "wiki/meetings/weekly-sync.md",
        },
      ];

      for (const row of cases) {
        const table = { ...noteNameTable, ...row.tableOverrides };
        const loaded = readFamilyTable(familyWikiFixture({ table }));
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) continue;

        const planned = expectedNotePath(row.input, loaded.table);
        expect(planned, row.label).toBe(row.expectedPath);
        if (planned === null) continue;

        const note = makeNote({
          family: row.input.family,
          heading: row.input.title,
          created: row.input.created ?? null,
          ...(row.sectionName === undefined
            ? {}
            : { sectionName: row.sectionName }),
          ...(row.sectionBody === undefined
            ? {}
            : { sectionBody: row.sectionBody }),
        });
        expect(checkSummary(table, { [planned]: note }), row.label).toEqual(
          row.expectedFindings ?? [],
        );
      }
    },
    thirteenNoteNameAgreementCasesTimeout,
  );

  test("noteNameByteLimit and checkNoteNameBytes enforce exact UTF-8 byte boundary with staging overhead", () => {
    expect(noteNameByteLimit).toBe(214);
    const exactAscii = `${"a".repeat(noteNameByteLimit - 3)}.md`;
    const overAscii = `${"a".repeat(noteNameByteLimit - 2)}.md`;
    const stagedName = basename(
      savedNameFor(`wiki/projects/${exactAscii}`, `op-${"0".repeat(32)}`),
    );
    expect(Buffer.byteLength(stagedName, "utf8")).toBe(255);

    expect(checkNoteNameBytes(exactAscii)).toEqual({
      ok: true,
      bytes: noteNameByteLimit,
    });
    expect(checkNoteNameBytes(`wiki/projects/${exactAscii}`)).toEqual({
      ok: true,
      bytes: noteNameByteLimit,
    });

    const overOutcome = checkNoteNameBytes(`wiki/projects/${overAscii}`);
    expect(overOutcome.ok).toBe(false);
    if (!overOutcome.ok) {
      expect(overOutcome.bytes).toBe(noteNameByteLimit + 1);
      expect(overOutcome.limit).toBe(noteNameByteLimit);
      expect(overOutcome.repair).toContain(String(noteNameByteLimit + 1));
      expect(overOutcome.repair).toContain(String(noteNameByteLimit));
      expect(overOutcome.repair).toContain("Repair:");
    }

    const exactMultibyte = `${"é".repeat(105)}a.md`;
    const overMultibyte = `${"é".repeat(106)}.md`;
    expect(exactMultibyte.length).toBeLessThan(noteNameByteLimit);
    expect(overMultibyte.length).toBeLessThan(noteNameByteLimit);
    expect(checkNoteNameBytes(exactMultibyte)).toEqual({
      ok: true,
      bytes: noteNameByteLimit,
    });

    const overMultibyteOutcome = checkNoteNameBytes(overMultibyte);
    expect(overMultibyteOutcome.ok).toBe(false);
    if (!overMultibyteOutcome.ok) {
      expect(overMultibyteOutcome.bytes).toBe(noteNameByteLimit + 1);
      expect(overMultibyteOutcome.limit).toBe(noteNameByteLimit);
      expect(overMultibyteOutcome.repair).toContain("Repair:");
    }
  });
});
