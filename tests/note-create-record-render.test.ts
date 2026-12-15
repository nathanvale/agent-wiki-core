import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  authoringWikiTable,
  createNoteCli,
  expectCleanWikiChecks,
  noteCreateArgs,
} from "./support/note-create.ts";
import {
  readPlanFingerprints,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import { fixedTestDay } from "./support/seal-check.ts";

async function expectCleanNoteCheck(
  cli: ReturnType<typeof createNoteCli>,
  wikiRoot: string,
) {
  const noteRun = await cli.inProcess(["note", "check", "--wiki", wikiRoot]);
  expect(noteRun.kind).toBe("envelope");
  if (noteRun.kind !== "envelope") return;
  expect(noteRun.exitCode, noteRun.envelope.message).toBe(0);
  expect(noteRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
}

describe("note create clean record rendering", () => {
  test("creates a plain record without template hints or optional headings and supports note edit with createIfMissing", async () => {
    const wiki = familyWikiFixture({ table: authoringWikiTable });
    const cli = createNoteCli(newStateHome());

    const created = await cli.inProcess(
      noteCreateArgs(wiki, "project", "Garden Shed"),
    );
    expect(created.kind).toBe("envelope");
    if (created.kind !== "envelope") return;
    expect(created.exitCode, created.envelope.message).toBe(0);

    const notePath = join(wiki, "wiki/projects/garden-shed.md");
    const expectedCreatedText = [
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
      "## Scope",
      "",
    ].join("\n");
    const createdDiskText = readFileSync(notePath, "utf8");
    expect(createdDiskText).toBe(expectedCreatedText);
    expect(createdDiskText).not.toContain("<!--");

    await expectCleanNoteCheck(cli, wiki);

    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Purpose",
          line: "- Store garden tools out of the rain.",
        },
        {
          kind: "append",
          section: "Scope",
          line: "- Build a cedar frame beside the fence.",
        },
        {
          kind: "append",
          section: "Close",
          line: "- Hand over the shed keys.",
          createIfMissing: true,
        },
      ],
    });

    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const fingerprints = readPlanFingerprints(planned.envelope.result.data);

    const applied = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
      "--base-fingerprint",
      fingerprints.baseFingerprint,
      "--after-fingerprint",
      fingerprints.afterFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const expectedEditedText = [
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
      "- Store garden tools out of the rain.",
      "",
      "## Scope",
      "",
      "- Build a cedar frame beside the fence.",
      "",
      "## Close",
      "",
      "- Hand over the shed keys.",
      "",
    ].join("\n");
    const editedDiskText = readFileSync(notePath, "utf8");
    expect(editedDiskText).toBe(expectedEditedText);
    expect(editedDiskText).not.toContain("<!--");

    await expectCleanWikiChecks(cli, wiki);
  });

  test("creates a variant record keeping variant headings without hints and omitting optional family headings", async () => {
    const wiki = familyWikiFixture({ table: authoringWikiTable });
    const cli = createNoteCli(newStateHome());

    const created = await cli.inProcess([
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
    expect(created.kind).toBe("envelope");
    if (created.kind !== "envelope") return;
    expect(created.exitCode, created.envelope.message).toBe(0);

    const relativePath = `wiki/studies/${fixedTestDay}-river-survey.md`;
    const notePath = join(wiki, relativePath);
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
      "## Site",
      "",
      "## Weather",
      "",
      "## Sources",
      "",
    ].join("\n");
    const diskText = readFileSync(notePath, "utf8");
    expect(diskText).toBe(expectedText);
    expect(diskText).not.toContain("<!--");

    await expectCleanNoteCheck(cli, wiki);

    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Summary",
          line: "- Measured flow depth at three bends.",
        },
        {
          kind: "append",
          section: "Sources",
          line: "- Field notebook 2026-06-15.",
        },
        {
          kind: "append",
          section: "Notes",
          line: "- Revisit after autumn rain.",
          createIfMissing: true,
        },
      ],
    });
    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      relativePath,
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const fingerprints = readPlanFingerprints(planned.envelope.result.data);
    const applied = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      relativePath,
      "--edit-file",
      editFile,
      "--base-fingerprint",
      fingerprints.baseFingerprint,
      "--after-fingerprint",
      fingerprints.afterFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    await expectCleanWikiChecks(cli, wiki);
  });
});
