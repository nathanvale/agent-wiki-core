import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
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
  noteFileArgs,
  readUnfinishedCases,
  unconfirmedNoteCli,
} from "./support/note-create.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./support/seal-check.ts";
import { root, spawnCliPlain, spawnCoreCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

describe("note file happy paths and independent read-back", () => {
  test("files a headerless unfiled note to its family folder, fills required header fields, removes unfiled copy, and passes family check and note check", async () => {
    const unfiledText =
      "# Garden Shed\n\n## Purpose\n\nKeep tools dry and off the garage floor.\n";
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/garden-shed-draft.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/garden-shed-draft.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(run.envelope.result.data).toEqual({
      status: "filed",
      family: "project",
      title: "Garden Shed",
      sourcePath: "wiki/inbox/garden-shed-draft.md",
      path: "wiki/projects/garden-shed.md",
      created: fixedTestDay,
      createdFrom: "today",
    });

    const targetPath = join(wiki, "wiki/projects/garden-shed.md");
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
      "Keep tools dry and off the garage floor.",
      "",
    ].join("\n");
    expect(readFileSync(targetPath, "utf8")).toBe(expectedText);
    expect(existsSync(join(wiki, "wiki/inbox/garden-shed-draft.md"))).toBe(
      false,
    );

    await expectCleanWikiChecks(cli, wiki);
  });

  test("files an unfiled person note, derives record_id when missing, omits title per person contract, preserves existing fields, and passes checks", async () => {
    const unfiledText = [
      "---",
      'title: "Ada Lovelace"',
      'summary: "Ada Lovelace, mathematician."',
      'created: "2026-03-10"',
      "tags: [people]",
      'aliases: ["Augusta Ada King"]',
      "---",
      "",
      "## My notes",
      "",
      "Wrote the first published algorithm.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/ada.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/ada.md", "person"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(run.envelope.result.data).toEqual({
      status: "filed",
      family: "person",
      title: "Ada Lovelace",
      sourcePath: "wiki/inbox/ada.md",
      path: "wiki/people/ada-lovelace.md",
      recordId: "person_ada_lovelace",
      created: "2026-03-10",
      createdFrom: "created",
    });

    const targetPath = join(wiki, "wiki/people/ada-lovelace.md");
    const expectedText = [
      "---",
      "family: person",
      'summary: "Ada Lovelace, mathematician."',
      'created: "2026-03-10"',
      "tags: [example-wiki, people]",
      "record_id: person_ada_lovelace",
      'aliases: ["Augusta Ada King"]',
      "status: active",
      `updated: "${fixedTestDay}"`,
      "---",
      "",
      "## My notes",
      "",
      "Wrote the first published algorithm.",
      "",
    ].join("\n");
    expect(readFileSync(targetPath, "utf8")).toBe(expectedText);
    expect(existsSync(join(wiki, "wiki/inbox/ada.md"))).toBe(false);

    await expectCleanWikiChecks(cli, wiki);
  });

  test("preserves an existing valid record_id on an unfiled person note", async () => {
    const unfiledText = [
      "---",
      'title: "Ada Lovelace"',
      "record_id: person_ada_custom",
      "---",
      "",
      "## My notes",
      "",
      "Custom record ID preserved.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/ada-custom.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/ada-custom.md", "person"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.data).toEqual({
      status: "filed",
      family: "person",
      title: "Ada Lovelace",
      sourcePath: "wiki/inbox/ada-custom.md",
      path: "wiki/people/ada-lovelace.md",
      recordId: "person_ada_custom",
      created: fixedTestDay,
      createdFrom: "today",
    });

    const content = readFileSync(
      join(wiki, "wiki/people/ada-lovelace.md"),
      "utf8",
    );
    expect(parseFrontmatterBlock(content)["record_id"]).toBe(
      "person_ada_custom",
    );
    expect(existsSync(join(wiki, "wiki/inbox/ada-custom.md"))).toBe(false);

    await expectCleanWikiChecks(cli, wiki);
  });

  test("files a dated-title variant note using --variant and passes family check and note check", async () => {
    const unfiledText =
      "# River Survey\n\n## Summary\n\nMeasured water depth along the bend.\n\n## Site\n\nNorth crossing.\n";
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/river-survey.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/river-survey.md", "study", "field"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(run.envelope.result.data).toEqual({
      status: "filed",
      family: "study",
      variant: "field",
      title: "River Survey",
      sourcePath: "wiki/inbox/river-survey.md",
      path: `wiki/studies/${fixedTestDay}-river-survey.md`,
      created: fixedTestDay,
      createdFrom: "today",
    });

    const targetPath = join(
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
      "Measured water depth along the bend.",
      "",
      "## Site",
      "",
      "North crossing.",
      "",
    ].join("\n");
    expect(readFileSync(targetPath, "utf8")).toBe(expectedText);
    expect(existsSync(join(wiki, "wiki/inbox/river-survey.md"))).toBe(false);

    await expectCleanWikiChecks(cli, wiki);
  });

  test("real process plain output covers JSON data and core CLI mounts note file", () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/plain-output.md": "# Plain Output\n\n## Notes\n\nBody.\n",
      },
    });
    const stateHome = newStateHome();
    const env = {
      XDG_STATE_HOME: stateHome,
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_FAMILY_CLOCK: `${fixedTestDay}T12:00:00Z`,
    };
    const plainRun = spawnCliPlain(
      consumerCliPath,
      noteFileArgs(wiki, "wiki/inbox/plain-output.md", "project"),
      { extraEnv: env },
    );
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toMatch(/^Diagnostics: .+\.jsonl$/m);
    expectPlainCovers(
      {
        status: "filed",
        family: "project",
        title: "Plain Output",
        sourcePath: "wiki/inbox/plain-output.md",
        path: "wiki/projects/plain-output.md",
        created: fixedTestDay,
        createdFrom: "today",
      },
      plainRun.stdout,
      { allowPlainLines: [/^Diagnostics: .+\.jsonl$/] },
    );
    expect(existsSync(join(wiki, "wiki/inbox/plain-output.md"))).toBe(false);

    const coreHelp = spawnCoreCliPlain(["note", "file", "--help"]);
    expect(coreHelp.exitCode, coreHelp.stderr).toBe(0);
    expect(coreHelp.stdout).toContain("--record");
    expect(coreHelp.stdout).toContain("--family");
    expect(coreHelp.stdout).toContain("--variant");
  });
});

describe("note file crash recovery, state report and generated class", () => {
  test("repeating after a stop between write and remove (planted filed file beside unfiled copy) leaves one filed note and no unfiled copy", async () => {
    const unfiledText = [
      "# Crash Recovery",
      "",
      "## Purpose",
      "",
      "Resume cleanly after a crash.",
      "",
    ].join("\n");
    const plantedFiledText = [
      "---",
      "family: project",
      'title: "Crash Recovery"',
      'summary: "Crash Recovery"',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "status: seed",
      `updated: "${fixedTestDay}"`,
      "---",
      "",
      "# Crash Recovery",
      "",
      "## Purpose",
      "",
      "Resume cleanly after a crash.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/crash-recovery.md": unfiledText,
        "wiki/projects/crash-recovery.md": plantedFiledText,
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/crash-recovery.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(
      readFileSync(join(wiki, "wiki/projects/crash-recovery.md"), "utf8"),
    ).toBe(plantedFiledText);
    expect(existsSync(join(wiki, "wiki/inbox/crash-recovery.md"))).toBe(false);
    expect(readdirSync(join(wiki, "wiki/projects"))).toEqual([
      "crash-recovery.md",
    ]);

    await expectCleanWikiChecks(cli, wiki);
  });

  test("unconfirmed note file leaves an unfinished case that state report names by note path, while another note still files", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/stuck-note.md": "# Stuck Note\n\n## Notes\n\nFirst.\n",
        "wiki/inbox/other-note.md": "# Other Note\n\n## Notes\n\nSecond.\n",
      },
    });
    const stateHome = newStateHome();
    const first = await unconfirmedNoteCli(stateHome).inProcess(
      noteFileArgs(wiki, "wiki/inbox/stuck-note.md", "project"),
    );
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.exitCode, first.envelope.message).toBe(3);
    expect(first.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_FILE_UNCONFIRMED",
    );
    expect(first.envelope.message).toContain("state report");
    expect(first.envelope.message).toContain("Repair:");

    const cli = createNoteCli(stateHome);
    expect(await readUnfinishedCases(cli)).toEqual(["fixture-wiki.note.file"]);

    const reportRun = await cli.inProcess(["state", "report"]);
    expect(reportRun.kind).toBe("envelope");
    if (reportRun.kind !== "envelope") return;
    expect(reportRun.exitCode, reportRun.envelope.message).toBe(0);
    const reportData = readObject(
      reportRun.envelope.result.data,
      "state report data",
      (record) => record,
    );
    const unfinished = Array.isArray(reportData["unfinished"])
      ? reportData["unfinished"]
      : [];
    expect(unfinished).toHaveLength(1);
    const entry = readObject(
      unfinished[0],
      "unfinished entry",
      (record) => record,
    );
    const resource = readObject(
      entry["resource"],
      "unfinished resource",
      (record) => record,
    );
    expect(resource["kind"]).toBe("note");
    expect(readString(resource["path"], "resource.path")).toEndWith(
      "/wiki/projects/stuck-note.md",
    );

    const fileOther = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/other-note.md", "project"),
    );
    expect(fileOther.kind).toBe("envelope");
    if (fileOther.kind !== "envelope") return;
    expect(fileOther.exitCode, fileOther.envelope.message).toBe(0);
    expect(fileOther.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/other-note.md"))).toBe(false);
    expect(existsSync(join(wiki, "wiki/projects/other-note.md"))).toBe(true);
  });

  test("generated unfiled notes across titles each file cleanly and pass family check", async () => {
    const titles = generatedTitles(20);
    const projectNotes: Record<string, string> = {};
    const personNotes: Record<string, string> = {};
    for (const [index, title] of titles.entries()) {
      projectNotes[`wiki/inbox/item-${String(index + 1)}.md`] =
        `# ${title}\n\n## Notes\n\nBody for item ${String(index + 1)}.\n`;
      personNotes[`wiki/inbox/person-${String(index + 1)}.md`] =
        `---\ntitle: ${JSON.stringify(title)}\n---\n\n## My notes\n\nBody for person ${String(index + 1)}.\n`;
    }

    const projectWiki = familyWikiFixture({
      table: createWikiTable,
      notes: projectNotes,
    });
    const personWiki = familyWikiFixture({
      table: createWikiTable,
      notes: personNotes,
    });
    const cli = createNoteCli();
    const filedProjectPaths = new Set<string>();

    for (const [index, title] of titles.entries()) {
      const sourcePath = `wiki/inbox/item-${String(index + 1)}.md`;
      const run = await cli.inProcess(
        noteFileArgs(projectWiki, sourcePath, "project"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      const data = readObject(
        run.envelope.result.data,
        "note file data",
        (record) => record,
      );
      const relativePath = readString(data["path"], "note file path");
      expect(relativePath.startsWith("wiki/projects/")).toBe(true);
      expect(relativePath.endsWith(".md")).toBe(true);
      expect(filedProjectPaths.has(relativePath)).toBe(false);
      filedProjectPaths.add(relativePath);
      expect(existsSync(join(projectWiki, sourcePath))).toBe(false);

      const content = readFileSync(join(projectWiki, relativePath), "utf8");
      const frontmatter = parseFrontmatterBlock(content);
      expect(frontmatter["family"]).toBe("project");
      expect(frontmatter["title"]).toBe(title);
      expect(frontmatter["created"]).toBe(fixedTestDay);
      expect(frontmatter["updated"]).toBe(fixedTestDay);
    }

    for (const index of titles.keys()) {
      const sourcePath = `wiki/inbox/person-${String(index + 1)}.md`;
      const run = await cli.inProcess(
        noteFileArgs(personWiki, sourcePath, "person"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      expect(existsSync(join(personWiki, sourcePath))).toBe(false);
    }

    expect(filedProjectPaths.size).toBe(titles.length);
    for (const checkedWiki of [projectWiki, personWiki]) {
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
});
