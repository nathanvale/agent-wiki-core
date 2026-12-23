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

const twoCommandTimeout = testTimeoutForCommands(2);
const threeCommandTimeout = testTimeoutForCommands(3);

function noteDoc(title: string, body: string, extraHeader = ""): string {
  const header =
    extraHeader === ""
      ? `title: "${title}"`
      : `title: "${title}"\n${extraHeader}`;
  return `---\n${header}\n---\n\n# ${title}\n\n${body}\n`;
}

function titleCase(value: string): string {
  return value.length === 0
    ? value
    : `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

function generateWikilinkTokens(
  names: readonly string[],
  casings: readonly ((value: string) => string)[],
): readonly string[] {
  const extensions = ["", ".md"];
  const fragments = ["", "#Notes", "#^block-1"];
  const aliases = ["", "|Display"];
  const prefixes = ["", "!"];
  const targets = names.flatMap((name) =>
    casings.flatMap((transform) =>
      extensions.map((ext) => `${transform(name)}${ext}`),
    ),
  );
  const suffixes = fragments.flatMap((fragment) =>
    aliases.map((alias) => `${fragment}${alias}`),
  );
  return targets.flatMap((target) =>
    suffixes.flatMap((suffix) =>
      prefixes.map((prefix) => `${prefix}[[${target}${suffix}]]`),
    ),
  );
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
    expect(envelope.message).toContain("[note] wiki/places/shed.md:10");
    expect(envelope.message).toContain("Rex");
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
    expect(envelope.message).toContain("[note] wiki/places/shed.md:7");
    expect(envelope.message).toContain("kettle.png");
    expect(envelope.message).toContain("Repair:");
  });

  test("reports dead wikilinks in alias, heading, and block forms naming the resolved target", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc(
        "Garden Shed",
        [
          "Alias: [[Rex|The Dog]].",
          "",
          "Heading: [[Kettle#Spout]].",
          "",
          "Block: [[Spade#^handle-1|Old Spade]].",
        ].join("\n"),
      ),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain("[note] wiki/places/shed.md:7");
    expect(envelope.message).toContain("Rex");
    expect(envelope.message).toContain("[note] wiki/places/shed.md:9");
    expect(envelope.message).toContain("Kettle");
    expect(envelope.message).toContain("[note] wiki/places/shed.md:11");
    expect(envelope.message).toContain("Spade");

    const completed = readDiagnosticsEvents(envelope).find(
      (entry) => entry["event"] === "notes.check.completed",
    );
    expect(completed?.["facts"]).toMatchObject({ findingCount: 3 });
  });

  test("reports a dead path-form wikilink even when a note with the same file name exists in another folder", () => {
    const folder = wikiFixture({
      "wiki/people/rex.md": noteDoc("Rex", "A friendly dog."),
      "wiki/places/shed.md": noteDoc("Garden Shed", "See [[wiki/places/rex]]."),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain("[note] wiki/places/shed.md:7");
    expect(envelope.message).toContain("wiki/places/rex");
  });

  test("merges dead wikilinks with MD057 broken relative links under DOMAIN_NOTES_BROKEN_LINKS and checks templates", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc(
        "Garden Shed",
        "See [missing](./no-note.md) and [[Rex]].",
      ),
      "templates/project.md": noteDoc("{{title}}", "Owner: [[Missing Owner]]."),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain(
      "[DOMAIN_NOTES_BROKEN_LINKS] links and references (3):",
    );
    expect(envelope.message).toContain("[note] wiki/places/shed.md:7 [MD057]");
    expect(envelope.message).toContain(
      "[note] wiki/places/shed.md:7 [wikilink]",
    );
    expect(envelope.message).toContain(
      "[template] templates/project.md:7 [wikilink]",
    );

    const completed = readDiagnosticsEvents(envelope).find(
      (entry) => entry["event"] === "notes.check.completed",
    );
    expect(completed?.["facts"]).toMatchObject({
      filesChecked: 2,
      findingCount: 3,
      findingsByLabel: { note: 2, template: 1 },
    });
  });

  test("passes live wikilinks matched case-insensitively, with or without .md, with alias/heading/block, by path, and embeds of any file type", () => {
    const folder = wikiFixture({
      "wiki/people/Rex.md": noteDoc("Rex", "A dog."),
      "wiki/places/kettle.md": noteDoc("Kettle", "A tin kettle."),
      "attachments/Shed-Plan.png": "png-bytes",
      "wiki/places/shed.md": noteDoc(
        "Garden Shed",
        [
          "Name: [[rex]] and [[REX.md]] and [[Rex|Good Boy]].",
          "",
          "Fragment: [[Kettle#Missing Heading]] and [[kettle#^block-9|Tin]].",
          "",
          "Path: [[wiki/people/rex]] and [[WIKI/PEOPLE/REX.MD]].",
          "",
          "Embed: ![[shed-plan.png]] and ![[attachments/Shed-Plan.png|200]].",
        ].join("\n"),
      ),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(0);
    expect(envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(envelope.result.data).toMatchObject({
      filesChecked: 3,
      findingCount: 0,
      findings: [],
    });
  });

  test("passes self heading and block wikilinks and dead wikilinks in code spans, fenced code blocks, and header fields", () => {
    const folder = wikiFixture({
      "wiki/places/shed.md": noteDoc(
        "Garden Shed",
        [
          "Self: [[#Details]], [[#^block-1]], [[#Details|Jump]], ![[#Details]].",
          "",
          "Inline code: `[[NoOne]]` and `` `[[NoTwo]]` ``.",
          "",
          "```text",
          "[[FencedOne]]",
          "![[fenced.png]]",
          "```",
          "",
          "## Details",
          "",
          "Plain prose.",
        ].join("\n"),
        'summary: "Refers to [[HeaderMissing]]"\naliases:\n  - "[[HeaderAlias]]"',
      ),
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
      expect(checkedFiled.envelope.message).toContain("Rex");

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
      expect(checkedEdited.envelope.message).toContain("Rex");
    },
    threeCommandTimeout,
  );

  test(
    "property check across generated wikilink forms: live forms pass and dead forms report exact counts",
    () => {
      const liveTokens = generateWikilinkTokens(
        ["rex", "kettle", "garden-shed"],
        [
          (value) => value.toLowerCase(),
          (value) => value.toUpperCase(),
          titleCase,
        ],
      );
      const deadTokens = generateWikilinkTokens(
        ["missing-dog", "lost-kettle"],
        [(value) => value],
      );

      const liveFolder = wikiFixture({
        "wiki/people/Rex.md": noteDoc("Rex", "A dog."),
        "wiki/places/Kettle.md": noteDoc("Kettle", "A kettle."),
        "wiki/places/Garden-Shed.md": noteDoc("Garden Shed", "A shed."),
        "wiki/places/all-live.md": noteDoc(
          "All Live",
          [
            liveTokens.join(" "),
            "",
            deadTokens.map((token) => `\`${token}\``).join(" "),
            "",
            "```text",
            ...deadTokens,
            "```",
          ].join("\n"),
          `summary: "Header ${deadTokens[0] ?? ""}"`,
        ),
      });

      const liveRun = runNoteCheck(["--wiki", liveFolder]);
      expect(liveRun.exitCode, liveRun.envelope.message).toBe(0);
      expect(liveRun.envelope.result.data).toMatchObject({
        findingCount: 0,
      });

      const deadFolder = wikiFixture({
        "wiki/places/all-dead.md": noteDoc("All Dead", deadTokens.join("\n\n")),
      });

      const deadRun = runNoteCheck(["--wiki", deadFolder]);
      expect(deadRun.exitCode, deadRun.envelope.message).toBe(3);
      expect(deadRun.envelope.result.causeCode).toBe(
        "DOMAIN_NOTES_BROKEN_LINKS",
      );
      const completed = readDiagnosticsEvents(deadRun.envelope).find(
        (entry) => entry["event"] === "notes.check.completed",
      );
      expect(completed?.["facts"]).toMatchObject({
        findingCount: deadTokens.length,
      });
    },
    twoCommandTimeout,
  );
});
