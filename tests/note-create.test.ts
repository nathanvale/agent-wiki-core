import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { parseFrontmatterBlock } from "./support/family-render-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./support/seal-check.ts";
import { root, spawnCliPlain, spawnCoreCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

function nextSeeded(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1664525) + 1013904223) >>> 0;
  return state.value;
}

const titleWords = [
  "Garden",
  "Shed",
  "Cafe",
  "Café",
  "2026",
  "Plan",
  "River",
  "Survey",
  "Note",
  "Engine",
  "Bridge",
  "Atlas",
] as const;

const titleJoiners = [" ", " - ", ": ", " & ", " / ", "'s "] as const;

function generatedTitles(count: number): readonly string[] {
  const state = { value: 248_001 };
  const titles: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const first = titleWords[nextSeeded(state) % titleWords.length] ?? "Note";
    const second =
      titleWords[nextSeeded(state) % titleWords.length] ?? "Record";
    const joiner = titleJoiners[nextSeeded(state) % titleJoiners.length] ?? " ";
    titles.push(`${first}${joiner}${second} ${String(index + 1)}`);
  }
  return titles;
}

describe("note create happy paths and independent read-back", () => {
  test("creates a standard family note with filled title, created, updated and summary, and passes family check and note check", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "Garden Shed",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(run.envelope.result.data).toEqual({
      status: "created",
      family: "project",
      title: "Garden Shed",
      path: "wiki/projects/garden-shed.md",
    });

    const expectedPath = join(wiki, "wiki/projects/garden-shed.md");
    const expectedText = [
      "---",
      "family: project",
      'title: "Garden Shed"',
      'summary: "Garden Shed"',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "status: seed",
      `updated: "${fixedTestDay}"`,
      "---",
      "",
      "# Garden Shed",
      "",
      "## Purpose",
      "",
      "<!-- Why this project matters. -->",
      "",
      "## Notes",
      "",
    ].join("\n");
    expect(readFileSync(expectedPath, "utf8")).toBe(expectedText);

    await expectCleanWikiChecks(cli, wiki);
  });

  test("creates a person record with required record_id, omits title per person contract, and passes family check and note check", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "person",
      "--title",
      "Ada Lovelace",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(run.envelope.result.data).toEqual({
      status: "created",
      family: "person",
      title: "Ada Lovelace",
      path: "wiki/people/ada-lovelace.md",
      recordId: "person_ada_lovelace",
    });

    const expectedPath = join(wiki, "wiki/people/ada-lovelace.md");
    const expectedText = [
      "---",
      "family: person",
      'summary: "Ada Lovelace"',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "record_id: person_ada_lovelace",
      "status: active",
      `updated: "${fixedTestDay}"`,
      "---",
      "",
      "## Relationship",
      "",
      "## My notes",
      "",
    ].join("\n");
    expect(readFileSync(expectedPath, "utf8")).toBe(expectedText);

    await expectCleanWikiChecks(cli, wiki);
  });

  test("creates a dated-title variant record and passes family check and note check", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "study",
      "--variant",
      "field",
      "--title",
      "River Survey",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(run.envelope.result.data).toEqual({
      status: "created",
      family: "study",
      variant: "field",
      title: "River Survey",
      path: `wiki/studies/${fixedTestDay}-river-survey.md`,
    });

    const expectedPath = join(
      wiki,
      `wiki/studies/${fixedTestDay}-river-survey.md`,
    );
    const expectedText = [
      "---",
      "family: study",
      'title: "River Survey"',
      'summary: "River Survey"',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "variant: field",
      "status: seed",
      "---",
      "",
      "# River Survey",
      "",
      "## Summary",
      "",
      "<!-- Short overview. -->",
      "",
      "## Site",
      "",
      "<!-- Where observations happened. -->",
      "",
      "## Notes",
      "",
    ].join("\n");
    expect(readFileSync(expectedPath, "utf8")).toBe(expectedText);

    await expectCleanWikiChecks(cli, wiki);
  });

  test("real process plain output covers JSON data and core CLI mounts note create", () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const env = {
      XDG_STATE_HOME: stateHome,
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_FAMILY_CLOCK: `${fixedTestDay}T12:00:00Z`,
    };
    const plainRun = spawnCliPlain(
      consumerCliPath,
      [
        "note",
        "create",
        "--wiki",
        wiki,
        "--family",
        "project",
        "--title",
        "Plain Output",
      ],
      { extraEnv: env },
    );
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expectPlainCovers(
      {
        status: "created",
        family: "project",
        title: "Plain Output",
        path: "wiki/projects/plain-output.md",
      },
      plainRun.stdout,
    );

    const coreHelp = spawnCoreCliPlain(["note", "create", "--help"]);
    expect(coreHelp.exitCode, coreHelp.stderr).toBe(0);
    expect(coreHelp.stdout).toContain("--family");
    expect(coreHelp.stdout).toContain("--variant");
    expect(coreHelp.stdout).toContain("--title");
  });
});

describe("note create repeat after write and generated title class", () => {
  test("repeating after the write leaves one note and refuses rather than writing a copy", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const cli = createNoteCli(stateHome);
    const args = [
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "Garden Shed",
    ];

    const first = await cli.inProcess(args);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.exitCode, first.envelope.message).toBe(0);

    const afterFirst = snapshotWikiFiles(wiki);
    const second = await cli.inProcess(args);
    expect(second.kind).toBe("envelope");
    if (second.kind !== "envelope") return;
    expect(second.exitCode).toBe(3);
    expect(second.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(second.envelope.message).toContain("wiki/projects/garden-shed.md");
    expect(second.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(afterFirst);
    expect(readdirSync(join(wiki, "wiki/projects"))).toEqual([
      "garden-shed.md",
    ]);
  });

  test("repeating after an unconfirmed write leaves one note and refuses rather than writing a copy", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const args = [
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "Crash Recovery",
    ];
    const unconfirmedCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      familyClock: () => new Date(`${fixedTestDay}T12:00:00Z`),
      stateHandle: (state) => ({
        descriptor: state.descriptor,
        report: state.report,
        history: state.history,
        transaction: (context, declaration, work) =>
          state.transaction(context, declaration, (transaction, published) =>
            work(
              {
                record: (effect, operation) =>
                  transaction.record(effect, operation, () =>
                    Promise.resolve(false),
                  ),
              },
              published,
            ),
          ),
      }),
    });

    const first = await unconfirmedCli.inProcess(args);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.exitCode).toBe(3);
    expect(first.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );

    const afterCrash = snapshotWikiFiles(wiki);
    expect(readdirSync(join(wiki, "wiki/projects"))).toEqual([
      "crash-recovery.md",
    ]);

    const repeatCli = createNoteCli(stateHome);
    const second = await repeatCli.inProcess(args);
    expect(second.kind).toBe("envelope");
    if (second.kind !== "envelope") return;
    expect(second.exitCode).toBe(3);
    expect(second.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(second.envelope.message).toContain(
      "wiki/projects/crash-recovery.md",
    );
    expect(second.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(afterCrash);
    expect(readdirSync(join(wiki, "wiki/projects"))).toEqual([
      "crash-recovery.md",
    ]);
  });

  test("generated titles each produce one valid note passing family check", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();
    const titles = generatedTitles(20);
    const createdPaths = new Set<string>();

    for (const title of titles) {
      const run = await cli.inProcess([
        "note",
        "create",
        "--wiki",
        wiki,
        "--family",
        "project",
        "--title",
        title,
      ]);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      const data = readObject(
        run.envelope.result.data,
        "note create data",
        (record) => record,
      );
      const relativePath = readString(data["path"], "note create path");
      expect(relativePath.startsWith("wiki/projects/")).toBe(true);
      expect(relativePath.endsWith(".md")).toBe(true);
      expect(createdPaths.has(relativePath)).toBe(false);
      createdPaths.add(relativePath);

      const content = readFileSync(join(wiki, relativePath), "utf8");
      const frontmatter = parseFrontmatterBlock(content);
      expect(frontmatter["family"]).toBe("project");
      expect(frontmatter["title"]).toBe(title);
      expect(frontmatter["created"]).toBe(fixedTestDay);
      expect(frontmatter["updated"]).toBe(fixedTestDay);
    }

    expect(createdPaths.size).toBe(titles.length);
    const familyRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(familyRun.kind).toBe("envelope");
    if (familyRun.kind !== "envelope") return;
    expect(familyRun.exitCode, familyRun.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(familyRun.envelope.result.data)).toEqual([]);
  });

  test("creating a note beside an existing note leaves both notes intact", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();
    mkdirSync(join(wiki, "wiki/projects"), { recursive: true });
    writeFileSync(
      join(wiki, "wiki/projects/existing.md"),
      [
        "---",
        "family: project",
        'title: "Existing"',
        'summary: "Existing"',
        `created: "${fixedTestDay}"`,
        "tags: [example-wiki]",
        "status: seed",
        `updated: "${fixedTestDay}"`,
        "---",
        "",
        "# Existing",
        "",
      ].join("\n"),
    );

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "New Project",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(readdirSync(join(wiki, "wiki/projects")).toSorted()).toEqual([
      "existing.md",
      "new-project.md",
    ]);
  });
});
