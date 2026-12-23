import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatterBlock } from "./support/family-render-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { root, spawnCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const laterTestDay = "2026-06-16";
const thirdTestDay = "2026-06-17";

const titleOnlyNoDateFieldTable = {
  ...createWikiTable,
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [{ name: "status", value: "seed" }],
      headings: [{ name: "Notes", optional: true }],
    },
  ],
};

type AcceptedCreatedCase = {
  readonly label: string;
  readonly sourcePath: string;
  readonly text: string;
  readonly expectedCreated: string;
  readonly expectedCreatedFrom: "created" | "date" | "file-name" | "today";
  readonly expectedDateField?: string;
};

const acceptedCreatedCases: readonly AcceptedCreatedCase[] = [
  {
    label: "leading file name date without header",
    sourcePath: "wiki/inbox/2024-01-02-shed.md",
    text: "# Shed\n\n## Notes\n\nTools in the shed.\n",
    expectedCreated: "2024-01-02",
    expectedCreatedFrom: "file-name",
  },
  {
    label: "date header field (unquoted YAML date)",
    sourcePath: "wiki/inbox/kettle-note.md",
    text: "---\ndate: 2019-05-06\n---\n\n# Kettle\n\n## Notes\n\nBoils fast.\n",
    expectedCreated: "2019-05-06",
    expectedCreatedFrom: "date",
    expectedDateField: "2019-05-06",
  },
  {
    label: "created header field beats date and file name",
    sourcePath: "wiki/inbox/2021-03-04-bench.md",
    text: '---\ncreated: "2023-05-06"\ndate: "2019-05-06"\n---\n\n# Bench\n\n## Notes\n\nOak plank.\n',
    expectedCreated: "2023-05-06",
    expectedCreatedFrom: "created",
    expectedDateField: "2019-05-06",
  },
  {
    label: "impossible file name date falls back to today",
    sourcePath: "wiki/inbox/2024-02-30-shed.md",
    text: "# Shed Repair\n\n## Notes\n\nImpossible calendar day.\n",
    expectedCreated: fixedTestDay,
    expectedCreatedFrom: "today",
  },
  {
    label: "future file name date falls back to today",
    sourcePath: "wiki/inbox/2027-01-10-shed.md",
    text: "# Future Shed\n\n## Notes\n\nFuture date in file name.\n",
    expectedCreated: fixedTestDay,
    expectedCreatedFrom: "today",
  },
  {
    label: "date header field beats file name date",
    sourcePath: "wiki/inbox/2024-01-02-kettle.md",
    text: '---\ndate: "2019-05-06"\n---\n\n# Kettle Care\n\n## Notes\n\nDescale monthly.\n',
    expectedCreated: "2019-05-06",
    expectedCreatedFrom: "date",
    expectedDateField: "2019-05-06",
  },
];

function readNoteFileData(data: unknown): {
  readonly path: string;
  readonly created: string;
  readonly createdFrom: string;
} {
  const record = readObject(data, "note file data", (value) => value);
  return {
    path: readString(record["path"], "note file path"),
    created: readString(record["created"], "note file created"),
    createdFrom: readString(record["createdFrom"], "note file createdFrom"),
  };
}

describe("note file created date resolution and reporting (#517)", () => {
  test.each(acceptedCreatedCases)(
    "resolves created for $label and reports created and createdFrom",
    async ({
      sourcePath,
      text,
      expectedCreated,
      expectedCreatedFrom,
      expectedDateField,
    }) => {
      const wiki = familyWikiFixture({
        table: createWikiTable,
        notes: { [sourcePath]: text },
      });
      const cli = createNoteCli();

      const run = await cli.inProcess(
        noteFileArgs(wiki, sourcePath, "project"),
      );

      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      const data = readNoteFileData(run.envelope.result.data);
      expect(data.created).toBe(expectedCreated);
      expect(data.createdFrom).toBe(expectedCreatedFrom);
      expect(run.envelope.message).toContain(expectedCreated);
      expect(run.envelope.message).toContain(expectedCreatedFrom);

      const diskText = readFileSync(join(wiki, data.path), "utf8");
      const frontmatter = parseFrontmatterBlock(diskText);
      expect(frontmatter["created"]).toBe(expectedCreated);
      if (expectedDateField !== undefined) {
        expect(frontmatter["date"]).toBe(expectedDateField);
      }
      expect(existsSync(join(wiki, sourcePath))).toBe(false);

      await expectCleanWikiChecks(cli, wiki);
    },
  );

  test("refuses an invalid date header field without writing", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/bad-date.md":
          '---\ntitle: "Bad Date"\ndate: "2024-02-30"\n---\n\nBody.\n',
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const badRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/bad-date.md", "project"),
    );
    expect(badRun.kind).toBe("envelope");
    if (badRun.kind !== "envelope") return;
    expect(badRun.exitCode, badRun.envelope.message).toBe(3);
    expect(badRun.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(badRun.envelope.message).toContain("invalid date header field");
    expect(badRun.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses a future date header field without writing", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/future-date.md":
          '---\ntitle: "Future Date"\ndate: "2027-01-10"\n---\n\nBody.\n',
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const futureRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/future-date.md", "project"),
    );
    expect(futureRun.kind).toBe("envelope");
    if (futureRun.kind !== "envelope") return;
    expect(futureRun.exitCode, futureRun.envelope.message).toBe(3);
    expect(futureRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(futureRun.envelope.message).toContain("future date header field");
    expect(futureRun.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("real process plain output names created and createdFrom for file-name source", () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/2024-01-02-shed.md": "# Garden Shed\n\n## Notes\n\nDry.\n",
      },
    });
    const env = {
      XDG_STATE_HOME: newStateHome(),
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_FAMILY_CLOCK: `${fixedTestDay}T12:00:00Z`,
    };
    const plainRun = spawnCliPlain(
      consumerCliPath,
      noteFileArgs(wiki, "wiki/inbox/2024-01-02-shed.md", "project"),
      { extraEnv: env },
    );
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expectPlainCovers(
      {
        status: "filed",
        family: "project",
        title: "Garden Shed",
        sourcePath: "wiki/inbox/2024-01-02-shed.md",
        path: "wiki/projects/garden-shed.md",
        created: "2024-01-02",
        createdFrom: "file-name",
        findings: [],
      },
      plainRun.stdout,
      {
        allowPlainLines: [
          /^Diagnostics: .+\.jsonl$/,
          /^Findings: 0 \(cross-note and item store checks need family check\)$/,
        ],
        allowPlainValues: ["0"],
      },
    );
  });

  test("generated class of file name date separators, invalid days, future days and non-date prefixes resolves consistently", async () => {
    const cases: readonly (readonly [
      string,
      string,
      string,
      "file-name" | "today",
    ])[] = [
      ["2024-01-02-hyphen.md", "Hyphen Case", "2024-01-02", "file-name"],
      [
        "2024-01-03_underscore.md",
        "Underscore Case",
        "2024-01-03",
        "file-name",
      ],
      ["2024-01-04 space.md", "Space Case", "2024-01-04", "file-name"],
      ["2024-01-05.md", "Bare Date Case", "2024-01-05", "file-name"],
      [
        `${fixedTestDay}-today-boundary.md`,
        "Today Boundary",
        fixedTestDay,
        "file-name",
      ],
      ["2026-06-16-tomorrow.md", "Tomorrow Case", fixedTestDay, "today"],
      ["2025-02-29-non-leap.md", "Non Leap Case", fixedTestDay, "today"],
      ["2024-04-31-april.md", "April Thirty One", fixedTestDay, "today"],
      ["2024-13-01-month.md", "Month Thirteen", fixedTestDay, "today"],
      ["2024-01-02joined.md", "Joined Prefix", fixedTestDay, "today"],
      ["shed-2024-01-02.md", "Trailing Date", fixedTestDay, "today"],
    ];
    const notes: Record<string, string> = {};
    for (const [fileName, title] of cases) {
      notes[`wiki/inbox/${fileName}`] =
        `# ${title}\n\n## Notes\n\nGenerated case.\n`;
    }
    const wiki = familyWikiFixture({ table: createWikiTable, notes });
    const cli = createNoteCli();

    for (const [fileName, , expectedCreated, expectedCreatedFrom] of cases) {
      const sourcePath = `wiki/inbox/${fileName}`;
      const run = await cli.inProcess(
        noteFileArgs(wiki, sourcePath, "project"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      const data = readNoteFileData(run.envelope.result.data);
      expect(data.created, fileName).toBe(expectedCreated);
      expect(data.createdFrom, fileName).toBe(expectedCreatedFrom);
      const frontmatter = parseFrontmatterBlock(
        readFileSync(join(wiki, data.path), "utf8"),
      );
      expect(frontmatter["created"], fileName).toBe(expectedCreated);
    }

    await expectCleanWikiChecks(cli, wiki);
  });
});

describe("note file later-day re-run with file name date (ruling 4)", () => {
  test("file-name-dated note filed on day one and re-run on a later day matches the filed note and leaves one filed note", async () => {
    const unfiledText = "# Garden Shed\n\n## Site\n\nBack fence.\n";
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/2024-01-02-shed.md": unfiledText,
      },
    });
    const argv = noteFileArgs(
      wiki,
      "wiki/inbox/2024-01-02-shed.md",
      "study",
      "field",
    );
    const dayOneCli = createNoteCli();
    const first = await dayOneCli.inProcess(argv);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.exitCode, first.envelope.message).toBe(0);
    expect(readdirSync(join(wiki, "wiki/studies"))).toEqual([
      "2024-01-02-garden-shed.md",
    ]);

    writeFileSync(
      join(wiki, "wiki/inbox/2024-01-02-shed.md"),
      unfiledText,
      "utf8",
    );
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );
    const repeat = await laterCli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const data = readNoteFileData(repeat.envelope.result.data);
    expect(data.created).toBe("2024-01-02");
    expect(data.createdFrom).toBe("file-name");

    expect(existsSync(join(wiki, "wiki/inbox/2024-01-02-shed.md"))).toBe(false);
    expect(readdirSync(join(wiki, "wiki/studies"))).toEqual([
      "2024-01-02-garden-shed.md",
    ]);
    const filedText = readFileSync(
      join(wiki, "wiki/studies/2024-01-02-garden-shed.md"),
      "utf8",
    );
    expect(parseFrontmatterBlock(filedText)["created"]).toBe("2024-01-02");

    await expectCleanWikiChecks(laterCli, wiki);
  });

  test("file-name-dated note on a later day adopts an earlier-day filed note that fell back to today", async () => {
    const earlierDayStudy = `---\nfamily: study\ntitle: "Garden Shed"\nsummary: "Garden Shed"\ncreated: "${fixedTestDay}"\ntags: [example-wiki]\nvariant: field\nstatus: seed\n---\n\n# Garden Shed\n\n## Site\n\nBack fence.\n`;
    const unfiledPath = `wiki/inbox/${laterTestDay}-shed.md`;
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        [unfiledPath]: "# Garden Shed\n\n## Site\n\nBack fence.\n",
        [`wiki/studies/${fixedTestDay}-garden-shed.md`]: earlierDayStudy,
      },
    });
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const run = await laterCli.inProcess(
      noteFileArgs(wiki, unfiledPath, "study", "field"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const data = readNoteFileData(run.envelope.result.data);
    expect(data.created).toBe(fixedTestDay);
    expect(data.createdFrom).toBe("today");
    expect(data.path).toBe(`wiki/studies/${fixedTestDay}-garden-shed.md`);
    expect(existsSync(join(wiki, unfiledPath))).toBe(false);
    expect(readdirSync(join(wiki, "wiki/studies"))).toEqual([
      `${fixedTestDay}-garden-shed.md`,
    ]);
    await expectCleanWikiChecks(laterCli, wiki);
  });

  test("dated-title note whose file name date was future on day one adopts the day-one filing on a later day (seed A)", async () => {
    const unfiledPath = `wiki/inbox/${laterTestDay}-shed.md`;
    const unfiledText = "# Garden Shed\n\n## Site\n\nBack fence.\n";
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { [unfiledPath]: unfiledText },
    });
    const argv = noteFileArgs(wiki, unfiledPath, "study", "field");

    const dayOneCli = createNoteCli();
    const first = await dayOneCli.inProcess(argv);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.exitCode, first.envelope.message).toBe(0);
    const firstData = readNoteFileData(first.envelope.result.data);
    expect(firstData.created).toBe(fixedTestDay);
    expect(firstData.createdFrom).toBe("today");
    expect(readdirSync(join(wiki, "wiki/studies"))).toEqual([
      `${fixedTestDay}-garden-shed.md`,
    ]);

    writeFileSync(join(wiki, unfiledPath), unfiledText, "utf8");
    const thirdDayCli = createNoteCli(
      newStateHome(),
      () => new Date(`${thirdTestDay}T12:00:00Z`),
    );
    const repeat = await thirdDayCli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const repeatData = readNoteFileData(repeat.envelope.result.data);
    expect(repeatData.created).toBe(fixedTestDay);
    expect(repeatData.createdFrom).toBe("today");
    expect(repeatData.path).toBe(`wiki/studies/${fixedTestDay}-garden-shed.md`);
    expect(existsSync(join(wiki, unfiledPath))).toBe(false);
    expect(readdirSync(join(wiki, "wiki/studies"))).toEqual([
      `${fixedTestDay}-garden-shed.md`,
    ]);
    const filedText = readFileSync(
      join(wiki, `wiki/studies/${fixedTestDay}-garden-shed.md`),
      "utf8",
    );
    expect(parseFrontmatterBlock(filedText)["created"]).toBe(fixedTestDay);
    await expectCleanWikiChecks(thirdDayCli, wiki);
  });

  test("title family without a date field adopts the day-one filing when a future file name date has passed (seed D)", async () => {
    const unfiledPath = `wiki/inbox/${laterTestDay}-shed.md`;
    const unfiledText = "# Garden Shed\n\n## Notes\n\nBack fence.\n";
    const wiki = familyWikiFixture({
      table: titleOnlyNoDateFieldTable,
      notes: { [unfiledPath]: unfiledText },
    });
    const argv = noteFileArgs(wiki, unfiledPath, "project");

    const dayOneCli = createNoteCli();
    const first = await dayOneCli.inProcess(argv);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.exitCode, first.envelope.message).toBe(0);
    const firstData = readNoteFileData(first.envelope.result.data);
    expect(firstData.created).toBe(fixedTestDay);
    expect(firstData.createdFrom).toBe("today");
    expect(readdirSync(join(wiki, "wiki/projects"))).toEqual([
      "garden-shed.md",
    ]);

    writeFileSync(join(wiki, unfiledPath), unfiledText, "utf8");
    const thirdDayCli = createNoteCli(
      newStateHome(),
      () => new Date(`${thirdTestDay}T12:00:00Z`),
    );
    const repeat = await thirdDayCli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const repeatData = readNoteFileData(repeat.envelope.result.data);
    expect(repeatData.created).toBe(fixedTestDay);
    expect(repeatData.createdFrom).toBe("today");
    expect(repeatData.path).toBe("wiki/projects/garden-shed.md");
    expect(existsSync(join(wiki, unfiledPath))).toBe(false);
    expect(readdirSync(join(wiki, "wiki/projects"))).toEqual([
      "garden-shed.md",
    ]);
    const filedText = readFileSync(
      join(wiki, "wiki/projects/garden-shed.md"),
      "utf8",
    );
    expect(parseFrontmatterBlock(filedText)["created"]).toBe(fixedTestDay);
    await expectCleanWikiChecks(thirdDayCli, wiki);
  });
});
