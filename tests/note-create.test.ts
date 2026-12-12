import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatterBlock } from "./support/family-render-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  generatedTitles,
  noteCreateArgs,
  readUnfinishedCases,
  snapshotWikiFiles,
  unconfirmedNoteCli,
} from "./support/note-create.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./support/seal-check.ts";
import { root, spawnCliPlain, spawnCoreCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

describe("note create happy paths and independent read-back", () => {
  test("creates a standard family note with filled title, created, updated and summary, and passes family check and note check", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteCreateArgs(wiki, "project", "Garden Shed"),
    );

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

    const run = await cli.inProcess(
      noteCreateArgs(wiki, "person", "Ada Lovelace"),
    );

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

  test("creates a hyphenated person record whose initial summary passes family check and note check", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteCreateArgs(wiki, "person", "Jean-Luc Picard"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(run.envelope.result.data).toEqual({
      status: "created",
      family: "person",
      title: "Jean-Luc Picard",
      path: "wiki/people/jean-luc-picard.md",
      recordId: "person_jean_luc_picard",
    });

    const content = readFileSync(
      join(wiki, "wiki/people/jean-luc-picard.md"),
      "utf8",
    );
    expect(parseFrontmatterBlock(content)["summary"]).toBe("Jean Luc Picard");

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
    expect(plainRun.stdout).toMatch(/^Diagnostics: .+\.jsonl$/m);
    expectPlainCovers(
      {
        status: "created",
        family: "project",
        title: "Plain Output",
        path: "wiki/projects/plain-output.md",
      },
      plainRun.stdout,
      { allowPlainLines: [/^Diagnostics: .+\.jsonl$/] },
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
    const args = noteCreateArgs(wiki, "project", "Garden Shed");

    const first = await cli.inProcess(args);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.exitCode, first.envelope.message).toBe(0);

    const afterFirst = snapshotWikiFiles(wiki);
    const second = await cli.inProcess(args);
    expect(second.kind).toBe("envelope");
    if (second.kind !== "envelope") return;
    expect(second.exitCode, second.envelope.message).toBe(3);
    expect(second.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(second.envelope.message).toContain("wiki/projects/garden-shed.md");
    expect(second.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(afterFirst);
    expect(readdirSync(join(wiki, "wiki/projects"))).toEqual([
      "garden-shed.md",
    ]);
  });

  test("unconfirmed create of note A still lets note B succeed", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const first = await unconfirmedNoteCli(stateHome).inProcess(
      noteCreateArgs(wiki, "project", "Crash Recovery"),
    );
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.exitCode, first.envelope.message).toBe(3);
    expect(first.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );
    const cli = createNoteCli(stateHome);
    expect(await readUnfinishedCases(cli)).toEqual([
      "fixture-wiki.note.create",
    ]);

    const createB = await cli.inProcess(
      noteCreateArgs(wiki, "project", "Other Project"),
    );
    expect(createB.kind).toBe("envelope");
    if (createB.kind !== "envelope") return;
    expect(createB.exitCode, createB.envelope.message).toBe(0);
    expect(createB.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(readdirSync(join(wiki, "wiki/projects")).toSorted()).toEqual([
      "crash-recovery.md",
      "other-project.md",
    ]);
  });

  test("rerunning an unconfirmed note clears its unresolved case and leaves one note", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const argsA = noteCreateArgs(wiki, "project", "Crash Recovery");
    const first = await unconfirmedNoteCli(stateHome).inProcess(argsA);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );
    const cli = createNoteCli(stateHome);
    expect(await readUnfinishedCases(cli)).toEqual([
      "fixture-wiki.note.create",
    ]);
    const noteAPath = join(wiki, "wiki/projects/crash-recovery.md");
    const noteABytes = readFileSync(noteAPath, "utf8");

    const rerunA = await cli.inProcess(argsA);
    expect(rerunA.kind).toBe("envelope");
    if (rerunA.kind !== "envelope") return;
    expect(rerunA.exitCode, rerunA.envelope.message).toBe(3);
    expect(rerunA.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(rerunA.envelope.message).toBe(
      "Note already exists at wiki/projects/crash-recovery.md. Repair: edit the existing note or pass a different --title and run note create again.",
    );
    expect(await readUnfinishedCases(cli)).toEqual([]);
    expect(readFileSync(noteAPath, "utf8")).toBe(noteABytes);
    expect(readdirSync(join(wiki, "wiki/projects"))).toEqual([
      "crash-recovery.md",
    ]);

    const personStateHome = newStateHome();
    const personArgs = noteCreateArgs(wiki, "person", "Ada Lovelace");
    const unconfirmedPerson =
      await unconfirmedNoteCli(personStateHome).inProcess(personArgs);
    expect(unconfirmedPerson.kind).toBe("envelope");
    if (unconfirmedPerson.kind !== "envelope") return;
    expect(unconfirmedPerson.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );
    const personCli = createNoteCli(personStateHome);
    const rerunPerson = await personCli.inProcess(personArgs);
    expect(rerunPerson.kind).toBe("envelope");
    if (rerunPerson.kind !== "envelope") return;
    expect(rerunPerson.exitCode, rerunPerson.envelope.message).toBe(3);
    expect(rerunPerson.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(await readUnfinishedCases(personCli)).toEqual([]);
    expect(readdirSync(join(wiki, "wiki/people"))).toEqual(["ada-lovelace.md"]);
  });

  test("rerunning an unconfirmed note whose file on disk was modified refuses without superseding", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const args = noteCreateArgs(wiki, "project", "Edited Note");
    const unconfirmed = await unconfirmedNoteCli(stateHome).inProcess(args);
    expect(unconfirmed.kind).toBe("envelope");
    if (unconfirmed.kind !== "envelope") return;
    expect(unconfirmed.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );
    const editedPath = join(wiki, "wiki/projects/edited-note.md");
    writeFileSync(editedPath, "# Hand edited\n");
    const cli = createNoteCli(stateHome);
    const rerun = await cli.inProcess(args);
    expect(rerun.kind).toBe("envelope");
    if (rerun.kind !== "envelope") return;
    expect(rerun.exitCode, rerun.envelope.message).toBe(3);
    expect(rerun.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(rerun.envelope.message).toBe(
      "Note already exists at wiki/projects/edited-note.md. Repair: edit the existing note or pass a different --title and run note create again.",
    );
    expect(readFileSync(editedPath, "utf8")).toBe("# Hand edited\n");
    expect(await readUnfinishedCases(cli)).toEqual([
      "fixture-wiki.note.create",
    ]);
  });

  test("unresolved-case refusal names state report and states the note stays blocked until a qualified close exists", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const first = await unconfirmedNoteCli(stateHome, {
      unknownScope: true,
    }).inProcess(noteCreateArgs(wiki, "project", "Unknown Scope Seed"));
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );
    const blocked = await createNoteCli(stateHome).inProcess(
      noteCreateArgs(wiki, "project", "Blocked Note"),
    );
    expect(blocked.kind).toBe("envelope");
    if (blocked.kind !== "envelope") return;
    expect(blocked.exitCode, blocked.envelope.message).toBe(3);
    expect(blocked.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNRESOLVED",
    );
    expect(blocked.envelope.message).toBe(
      "Note create refused (unresolved-case) for wiki/projects/blocked-note.md. Repair: run state report to see the note path and operation id, then check wiki/projects/blocked-note.md on disk by hand. That note stays blocked until a qualified close exists.",
    );
    expect(blocked.envelope.message).not.toContain("and retry");
  });

  test("generated titles each produce one valid note passing family check", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();
    const titles = generatedTitles(20);
    const createdPaths = new Set<string>();

    for (const title of titles) {
      const run = await cli.inProcess(noteCreateArgs(wiki, "project", title));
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

    const personWiki = familyWikiFixture({ table: createWikiTable });
    for (const title of titles) {
      const run = await cli.inProcess(
        noteCreateArgs(personWiki, "person", title),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
    }

    expect(createdPaths.size).toBe(titles.length);
    for (const checkedWiki of [wiki, personWiki]) {
      const familyRun = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        checkedWiki,
      ]);
      expect(familyRun.kind).toBe("envelope");
      if (familyRun.kind !== "envelope") return;
      expect(familyRun.exitCode, familyRun.envelope.message).toBe(0);
      expect(readFamilyCheckFindings(familyRun.envelope.result.data)).toEqual(
        [],
      );
    }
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

    const run = await cli.inProcess(
      noteCreateArgs(wiki, "project", "New Project"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(readdirSync(join(wiki, "wiki/projects")).toSorted()).toEqual([
      "existing.md",
      "new-project.md",
    ]);
  });
});
