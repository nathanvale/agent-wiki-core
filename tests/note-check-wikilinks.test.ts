import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  noteFileArgs,
} from "./support/note-create.ts";
import {
  makeNoteEditCli,
  makeNoteEditWiki,
  readPlanFingerprints,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import { readDiagnosticsEvents, runNoteCheck } from "./support/note-check.ts";
import { testTimeoutForCommands, wikiFixture } from "./support/wiki.ts";

const threeCommandTimeout = testTimeoutForCommands(3);

function noteDoc(title: string, body: string, extraHeader = ""): string {
  const header =
    extraHeader === ""
      ? `title: "${title}"`
      : `title: "${title}"\n${extraHeader}`;
  return `---\n${header}\n---\n\n# ${title}\n\n${body}\n`;
}

describe("note check dead wikilinks", () => {
  test("gate fixture reports only the body dead wikilink and ignores the code span and header field", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc(
        "Garden Shed",
        "Use `[[Kettle]]` as an example.\n\nSee [[Rex]].",
        'summary: "Notes about [[Barn]]"',
      ),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.outcome).toBe("refused");
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain(
      "[note] wiki/places/shed.md:10 [wikilink] Wikilink 'Rex' leads to no file in this wiki.",
    );
    expect(envelope.message).toContain("relative Markdown link");
    expect(envelope.message).toContain("ADR 0005");
    expect(envelope.message).not.toContain("Kettle");
    expect(envelope.message).not.toContain("Barn");

    const completed = readDiagnosticsEvents(envelope).find(
      (entry) => entry["event"] === "notes.check.completed",
    );
    expect(completed?.["facts"]).toMatchObject({
      filesChecked: 1,
      findingCount: 1,
    });
  });

  test("reports a dead wikilink embed in the note body", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc("Garden Shed", "Photo: ![[kettle.png]]."),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain(
      "[note] wiki/places/shed.md:7 [wikilink] Wikilink embed 'kettle.png' leads to no file in this wiki.",
    );
    expect(envelope.message).toContain("Repair:");
  });

  test.each([
    {
      label: "alias form",
      body: "Alias: [[Rex|The Dog]].",
      expectedTarget: "Rex",
    },
    {
      label: "heading form",
      body: "Heading: [[Kettle#Spout]].",
      expectedTarget: "Kettle",
    },
    {
      label: "block form with alias",
      body: "Block: [[Spade#^handle-1|Old Spade]].",
      expectedTarget: "Spade",
    },
  ])(
    "reports dead wikilink in $label naming the resolved target",
    ({ body, expectedTarget }) => {
      const folder = wikiFixture({
        "wiki/places/shed.md": noteDoc("Garden Shed", body),
      });

      const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

      expect(exitCode, envelope.message).toBe(3);
      expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
      expect(envelope.message).toContain(
        `[note] wiki/places/shed.md:7 [wikilink] Wikilink '${expectedTarget}' leads to no file in this wiki.`,
      );

      const completed = readDiagnosticsEvents(envelope).find(
        (entry) => entry["event"] === "notes.check.completed",
      );
      expect(completed?.["facts"]).toMatchObject({ findingCount: 1 });
    },
  );

  test("merges dead wikilinks with MD057 broken relative links under DOMAIN_NOTES_BROKEN_LINKS", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc(
        "Garden Shed",
        "See [missing](./no-note.md) and [[Rex]].",
      ),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain(
      "[DOMAIN_NOTES_BROKEN_LINKS] links and references (2):",
    );
    expect(envelope.message).toContain("[note] wiki/places/shed.md:7 [MD057]");
    expect(envelope.message).toContain(
      "[note] wiki/places/shed.md:7 [wikilink] Wikilink 'Rex' leads to no file in this wiki.",
    );

    const completed = readDiagnosticsEvents(envelope).find(
      (entry) => entry["event"] === "notes.check.completed",
    );
    expect(completed?.["facts"]).toMatchObject({
      filesChecked: 1,
      findingCount: 2,
      findingsByLabel: { note: 2, template: 0 },
    });
  });

  test("checks templates for dead wikilinks under DOMAIN_NOTES_BROKEN_LINKS", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc("Garden Shed", "Plain prose."),
      "templates/project.md": noteDoc("{{title}}", "Owner: [[Missing Owner]]."),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain(
      "[DOMAIN_NOTES_BROKEN_LINKS] links and references (1):",
    );
    expect(envelope.message).toContain(
      "[template] templates/project.md:7 [wikilink] Wikilink 'Missing Owner' leads to no file in this wiki.",
    );

    const completed = readDiagnosticsEvents(envelope).find(
      (entry) => entry["event"] === "notes.check.completed",
    );
    expect(completed?.["facts"]).toMatchObject({
      filesChecked: 2,
      findingCount: 1,
      findingsByLabel: { note: 0, template: 1 },
    });
  });

  test.each([
    {
      label: "self heading link",
      body: "Self: [[#Details]].\n\n## Details\n\nPlain prose.",
      extraHeader: "",
    },
    {
      label: "self block link",
      body: "Self: [[#^block-1]].",
      extraHeader: "",
    },
    {
      label: "self heading link with alias",
      body: "Self: [[#Details|Jump]].\n\n## Details\n\nPlain prose.",
      extraHeader: "",
    },
    {
      label: "self heading embed",
      body: "Self: ![[#Details]].\n\n## Details\n\nPlain prose.",
      extraHeader: "",
    },
    {
      label: "dead wikilink in inline code span",
      body: "Inline code: `[[NoOne]]`.",
      extraHeader: "",
    },
    {
      label: "dead wikilink in double-backtick inline code span",
      body: "Inline code: `` `[[NoTwo]]` ``.",
      extraHeader: "",
    },
    {
      label: "dead wikilinks in fenced code block",
      body: ["```text", "[[FencedOne]]", "![[fenced.png]]", "```"].join("\n"),
      extraHeader: "",
    },
    {
      label: "dead wikilink in header string field",
      body: "Plain prose.",
      extraHeader: 'summary: "Refers to [[HeaderMissing]]"',
    },
    {
      label: "dead wikilink in header list field",
      body: "Plain prose.",
      extraHeader: 'aliases:\n  - "[[HeaderAlias]]"',
    },
  ])("passes $label", ({ body, extraHeader }) => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc("Garden Shed", body, extraHeader),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(0);
    expect(envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(envelope.result.data).toMatchObject({
      filesChecked: 1,
      findingCount: 0,
      findings: [],
    });
  });

  test("reports a dead wikilink on the line after a closing fence", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc(
        "Garden Shed",
        ["```text", "[[FencedOne]]", "```", "", "[[Rex]]"].join("\n"),
      ),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain(
      "[note] wiki/places/shed.md:11 [wikilink] Wikilink 'Rex' leads to no file in this wiki.",
    );
    expect(envelope.message).not.toContain("FencedOne");
    const completed = readDiagnosticsEvents(envelope).find(
      (entry) => entry["event"] === "notes.check.completed",
    );
    expect(completed?.["facts"]).toMatchObject({ findingCount: 1 });
  });

  test("reports a dead wikilink after an inline code span on the same line", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc("Garden Shed", "`code` then [[Rex]]"),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain(
      "[note] wiki/places/shed.md:7 [wikilink] Wikilink 'Rex' leads to no file in this wiki.",
    );
  });

  test(
    "does not block note file or note edit apply when a note has a dead wikilink, while note check reports it",
    async () => {
      const unfiledText =
        "# Kettle Repair\n\n## Purpose\n\nAsk [[Rex]] about the spare lid.\n";
      const fileWiki = familyWikiFixture({
        table: createWikiTable,
        notes: { "wiki/inbox/kettle-repair-draft.md": unfiledText },
      });
      const fileCli = createNoteCli();

      const filed = await fileCli.inProcess(
        noteFileArgs(fileWiki, "wiki/inbox/kettle-repair-draft.md", "project"),
      );
      expect(filed.kind).toBe("envelope");
      if (filed.kind !== "envelope") return;
      expect(filed.exitCode, filed.envelope.message).toBe(0);
      expect(filed.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      const filedPath = join(fileWiki, "wiki/projects/kettle-repair.md");
      expect(existsSync(filedPath)).toBe(true);
      expect(readFileSync(filedPath, "utf8")).toContain("[[Rex]]");

      const checkedFiled = runNoteCheck(["--wiki", fileWiki]);
      expect(checkedFiled.exitCode, checkedFiled.envelope.message).toBe(3);
      expect(checkedFiled.envelope.result.causeCode).toBe(
        "DOMAIN_NOTES_BROKEN_LINKS",
      );
      expect(checkedFiled.envelope.message).toContain(
        "Wikilink 'Rex' leads to no file in this wiki.",
      );

      const editWiki = makeNoteEditWiki();
      const editCli = makeNoteEditCli({ stateHome: newStateHome() });
      const editFile = writeEditFile({
        sectionLineEdits: [
          {
            kind: "append",
            section: "Overview",
            line: "- Borrow saw from [[Rex]].",
          },
        ],
      });
      const planned = await editCli.inProcess([
        "note",
        "edit",
        "plan",
        "--wiki",
        editWiki,
        "--note",
        "wiki/projects/garden-shed.md",
        "--edit-file",
        editFile,
      ]);
      expect(planned.kind).toBe("envelope");
      if (planned.kind !== "envelope") return;
      expect(planned.exitCode, planned.envelope.message).toBe(0);
      const fingerprints = readPlanFingerprints(planned.envelope.result.data);

      const applied = await editCli.inProcess([
        "note",
        "edit",
        "apply",
        "--wiki",
        editWiki,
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
      expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      expect(
        readFileSync(join(editWiki, "wiki/projects/garden-shed.md"), "utf8"),
      ).toContain("- Borrow saw from [[Rex]].");

      const checkedEdited = runNoteCheck(["--wiki", editWiki]);
      expect(checkedEdited.exitCode, checkedEdited.envelope.message).toBe(3);
      expect(checkedEdited.envelope.result.causeCode).toBe(
        "DOMAIN_NOTES_BROKEN_LINKS",
      );
      expect(checkedEdited.envelope.message).toContain(
        "Wikilink 'Rex' leads to no file in this wiki.",
      );
    },
    threeCommandTimeout,
  );
});
