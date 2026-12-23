import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readList, readRecord, readString } from "./support/json.ts";
import {
  authoringWikiTable,
  createNoteCli,
  createWikiTable,
  noteFileArgs,
} from "./support/note-create.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./support/seal-check.ts";
import { root, spawnCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

const contractedWikiTable = {
  ...createWikiTable,
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed", valueType: "text" },
        { name: "updated", value: '"{{date}}"', valueType: "date" },
      ],
      headings: [
        { name: "Purpose", hint: "Why this project matters.", optional: true },
        { name: "Notes", optional: true },
      ],
    },
  ],
};

const contractedAuthoringWikiTable = {
  ...authoringWikiTable,
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed", valueType: "text" },
        { name: "updated", value: '"{{date}}"', valueType: "date" },
      ],
      headings: [
        {
          name: "Purpose",
          hint: "Why {{title}} matters on {{date}}.",
          optional: false,
        },
        { name: "Scope", optional: false },
      ],
    },
  ],
};

function readNoteFileFindings(data: unknown): readonly {
  readonly path: string;
  readonly check: string;
  readonly kind: string;
  readonly detail: string;
}[] {
  const record = readRecord(data, "note file data");
  return readList(record["findings"], "note file findings").map(
    (item, index) => {
      const path = `note file findings[${String(index)}]`;
      const entry = readRecord(item, path);
      return {
        path: readString(entry["path"], `${path}.path`),
        check: readString(entry["check"], `${path}.check`),
        kind: readString(entry["kind"], `${path}.kind`),
        detail: readString(entry["detail"], `${path}.detail`),
      };
    },
  );
}

describe("note file findings parity with family check", () => {
  test("gate: files a note with one undeclared field and one unapproved tag and reports the exact findings family check reports", async () => {
    const unfiledText = [
      "---",
      'title: "Kettle Repair"',
      'summary: "Descale and tighten the handle on the brass kettle."',
      "tags: [kitchenware]",
      "rating: 6",
      "---",
      "",
      "# Kettle Repair",
      "",
      "## Purpose",
      "",
      "Keep the kettle safe to pour.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: contractedWikiTable,
      notes: { "wiki/inbox/kettle-repair.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/kettle-repair.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/projects/kettle-repair.md"))).toBe(true);
    expect(existsSync(join(wiki, "wiki/inbox/kettle-repair.md"))).toBe(false);

    const filedFindings = readNoteFileFindings(run.envelope.result.data);
    const familyCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") return;
    const expectedForPath = readFamilyCheckFindings(
      familyCheck.envelope.result.data,
    ).filter((finding) => finding.path === "wiki/projects/kettle-repair.md");

    expect(filedFindings).toEqual(expectedForPath);
    expect(filedFindings.map((finding) => finding.kind)).toEqual([
      "unapproved-tag",
      "header-field-invalid",
    ]);
    expect(filedFindings[1]?.detail).toContain("undeclared");
    expect(run.envelope.message).toContain("2 findings");
    expect(run.envelope.message.toLowerCase()).toContain(
      "cross-note and item store checks need family check",
    );
    expect(run.envelope.message.toLowerCase()).toContain(
      "fix the findings, then run family check",
    );
  });

  test("clean case: files a clean note with findings: []", async () => {
    const unfiledText = [
      "# Garden Shed",
      "",
      "## Purpose",
      "",
      "Keep tools dry and off the garage floor.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/garden-shed.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/garden-shed.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(readNoteFileFindings(run.envelope.result.data)).toEqual([]);
    expect(run.envelope.message).toContain("0 findings");
    expect(run.envelope.message.toLowerCase()).toContain(
      "cross-note and item store checks need family check",
    );
  });

  test("consumer note rule case: options reach note file and report wiki-rule findings matching family check", async () => {
    const unfiledText = [
      "# Shed Checklist",
      "",
      "## Purpose",
      "",
      "Contains WIKI_RULE_MARKER for the consumer rule.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/shed-checklist.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/shed-checklist.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const filedFindings = readNoteFileFindings(run.envelope.result.data);
    const familyCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") return;
    const expectedForPath = readFamilyCheckFindings(
      familyCheck.envelope.result.data,
    ).filter((finding) => finding.path === "wiki/projects/shed-checklist.md");

    expect(filedFindings).toEqual(expectedForPath);
    expect(filedFindings).toEqual([
      {
        path: "wiki/projects/shed-checklist.md",
        check: "wiki-rule",
        kind: "fixture-note-rule",
        detail: "Marker found in family=project baseTag=example-wiki.",
      },
    ]);
  });

  test("real process plain output lists each finding, names the count, and ends with the repair", () => {
    const unfiledText = [
      "---",
      'title: "Brass Kettle"',
      'summary: "Track spare gaskets for the brass kettle."',
      "tags: [kitchenware]",
      "rating: 6",
      "---",
      "",
      "# Brass Kettle",
      "",
      "## Purpose",
      "",
      "Replace worn seals.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: contractedWikiTable,
      notes: { "wiki/inbox/brass-kettle.md": unfiledText },
    });
    const env = {
      XDG_STATE_HOME: newStateHome(),
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_FAMILY_CLOCK: `${fixedTestDay}T12:00:00Z`,
    };
    const plainRun = spawnCliPlain(
      consumerCliPath,
      noteFileArgs(wiki, "wiki/inbox/brass-kettle.md", "project"),
      { extraEnv: env },
    );

    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toContain(
      "Findings: 2 (cross-note and item store checks need family check)",
    );
    expect(plainRun.stdout).toContain("unapproved-tag");
    expect(plainRun.stdout).toContain("undeclared");
    expect(plainRun.stdout).toContain(
      "Fix the findings, then run family check.",
    );
    const jsonFindings = [
      {
        path: "wiki/projects/brass-kettle.md",
        check: "base-fields",
        kind: "unapproved-tag",
        detail: 'Tag "kitchenware" is not in discoveryTags.',
      },
      {
        path: "wiki/projects/brass-kettle.md",
        check: "base-fields",
        kind: "header-field-invalid",
        detail:
          'Header field "rating" breaks rule undeclared: key is not declared for family "project".',
      },
    ];
    expectPlainCovers(
      {
        status: "filed",
        family: "project",
        title: "Brass Kettle",
        sourcePath: "wiki/inbox/brass-kettle.md",
        path: "wiki/projects/brass-kettle.md",
        created: fixedTestDay,
        createdFrom: "today",
        findings: jsonFindings,
      },
      plainRun.stdout,
      {
        allowPlainLines: [
          /^Diagnostics: .+\.jsonl$/,
          /^Findings: 2 \(cross-note and item store checks need family check\)$/,
          /^Fix the findings, then run family check\.$/,
        ],
        allowPlainValues: ["2"],
      },
    );
  });

  test("generated class of per-note defect combinations matches family check findings in exact order", async () => {
    const cases: readonly {
      readonly slug: string;
      readonly title: string;
      readonly extraHeader: readonly string[];
      readonly includeRequiredHeadings: boolean;
      readonly includeRuleMarker: boolean;
      readonly expectedKinds: readonly string[];
    }[] = [
      {
        slug: "clean-shed",
        title: "Clean Shed",
        extraHeader: [],
        includeRequiredHeadings: true,
        includeRuleMarker: false,
        expectedKinds: [],
      },
      {
        slug: "undeclared-only",
        title: "Undeclared Only",
        extraHeader: ["rating: 6"],
        includeRequiredHeadings: true,
        includeRuleMarker: false,
        expectedKinds: ["header-field-invalid"],
      },
      {
        slug: "tag-only",
        title: "Tag Only",
        extraHeader: ["tags: [kitchenware]"],
        includeRequiredHeadings: true,
        includeRuleMarker: false,
        expectedKinds: ["unapproved-tag"],
      },
      {
        slug: "missing-headings",
        title: "Missing Headings",
        extraHeader: [],
        includeRequiredHeadings: false,
        includeRuleMarker: false,
        expectedKinds: ["required-section-empty", "required-section-empty"],
      },
      {
        slug: "combined-defects",
        title: "Combined Defects",
        extraHeader: ["tags: [kitchenware]", "rating: 6", "extra_note: old"],
        includeRequiredHeadings: false,
        includeRuleMarker: true,
        expectedKinds: [
          "unapproved-tag",
          "header-field-invalid",
          "header-field-invalid",
          "required-section-empty",
          "required-section-empty",
          "fixture-note-rule",
        ],
      },
    ];

    for (const entry of cases) {
      const header = [
        "---",
        `title: "${entry.title}"`,
        ...entry.extraHeader,
        "---",
      ];
      const body = entry.includeRequiredHeadings
        ? [
            `# ${entry.title}`,
            "",
            "## Purpose",
            "",
            entry.includeRuleMarker
              ? "Keep tools dry with WIKI_RULE_MARKER."
              : "Keep tools dry.",
            "",
            "## Scope",
            "",
            "Back yard.",
            "",
          ]
        : [
            `# ${entry.title}`,
            "",
            entry.includeRuleMarker
              ? "Short note with WIKI_RULE_MARKER."
              : "Short note.",
            "",
          ];
      const sourcePath = `wiki/inbox/${entry.slug}.md`;
      const targetPath = `wiki/projects/${entry.slug}.md`;
      const wiki = familyWikiFixture({
        table: contractedAuthoringWikiTable,
        notes: { [sourcePath]: [...header, "", ...body].join("\n") },
      });
      const cli = createNoteCli();

      const filed = await cli.inProcess(
        noteFileArgs(wiki, sourcePath, "project"),
      );
      expect(filed.kind, entry.slug).toBe("envelope");
      if (filed.kind !== "envelope") continue;
      expect(filed.exitCode, `${entry.slug}: ${filed.envelope.message}`).toBe(
        0,
      );

      const familyCheck = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(familyCheck.kind, entry.slug).toBe("envelope");
      if (familyCheck.kind !== "envelope") continue;

      const filedFindings = readNoteFileFindings(filed.envelope.result.data);
      const expectedForPath = readFamilyCheckFindings(
        familyCheck.envelope.result.data,
      ).filter((finding) => finding.path === targetPath);

      expect(filedFindings, entry.slug).toEqual(expectedForPath);
      expect(
        filedFindings.map((finding) => finding.kind),
        entry.slug,
      ).toEqual([...entry.expectedKinds]);
    }
  });
});
