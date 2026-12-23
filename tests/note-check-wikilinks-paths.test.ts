import { describe, expect, test } from "bun:test";
import {
  noteDoc,
  readDiagnosticsEvents,
  runNoteCheck,
} from "./support/note-check.ts";
import { testTimeoutForCommands, wikiFixture } from "./support/wiki.ts";

const twoCommandTimeout = testTimeoutForCommands(2);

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

describe("note check wikilink path resolution", () => {
  test.each([
    {
      label: "case-insensitive file name",
      files: { "wiki/people/Rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[rex]].",
      expectedFilesChecked: 2,
    },
    {
      label: "file name with .md extension",
      files: { "wiki/people/Rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[REX.md]].",
      expectedFilesChecked: 2,
    },
    {
      label: "file name with alias",
      files: { "wiki/people/Rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[Rex|Good Boy]].",
      expectedFilesChecked: 2,
    },
    {
      label: "file name with heading fragment",
      files: { "wiki/places/kettle.md": noteDoc("Kettle", "A tin kettle.") },
      body: "See [[Kettle#Missing Heading]].",
      expectedFilesChecked: 2,
    },
    {
      label: "file name with block fragment and alias",
      files: { "wiki/places/kettle.md": noteDoc("Kettle", "A tin kettle.") },
      body: "See [[kettle#^block-9|Tin]].",
      expectedFilesChecked: 2,
    },
    {
      label: "full wiki-relative path without .md",
      files: { "wiki/people/Rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[wiki/people/rex]].",
      expectedFilesChecked: 2,
    },
    {
      label: "full wiki-relative path with .md case-insensitively",
      files: { "wiki/people/Rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[WIKI/PEOPLE/REX.MD]].",
      expectedFilesChecked: 2,
    },
    {
      label: "embed by file name for non-Markdown file",
      files: { "attachments/Shed-Plan.png": "png-bytes" },
      body: "Photo: ![[shed-plan.png]].",
      expectedFilesChecked: 1,
    },
    {
      label: "embed by path with alias",
      files: { "attachments/Shed-Plan.png": "png-bytes" },
      body: "Photo: ![[attachments/Shed-Plan.png|200]].",
      expectedFilesChecked: 1,
    },
    {
      label: "partial path at folder boundary",
      files: { "wiki/people/rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[people/rex]].",
      expectedFilesChecked: 2,
    },
    {
      label: "partial path at folder boundary case-insensitively with .md",
      files: { "wiki/people/Rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[PEOPLE/REX.MD]].",
      expectedFilesChecked: 2,
    },
    {
      label: "relative parent path against note folder",
      files: { "wiki/people/rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[../people/rex]].",
      expectedFilesChecked: 2,
    },
    {
      label: "relative parent path case-insensitively with .md",
      files: { "wiki/people/Rex.md": noteDoc("Rex", "A dog.") },
      body: "See [[../PEOPLE/REX.MD]].",
      expectedFilesChecked: 2,
    },
    {
      label: "relative same-folder path against note folder",
      files: { "wiki/places/kettle.md": noteDoc("Kettle", "A tin kettle.") },
      body: "See [[./kettle]].",
      expectedFilesChecked: 2,
    },
  ])(
    "passes live wikilink matched by $label",
    ({ files, body, expectedFilesChecked }) => {
      const folder = wikiFixture({
        ...files,
        "wiki/places/shed.md": noteDoc("Garden Shed", body),
      });

      const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

      expect(exitCode, envelope.message).toBe(0);
      expect(envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(envelope.result.data).toMatchObject({
        filesChecked: expectedFilesChecked,
        findingCount: 0,
        findings: [],
      });
    },
  );

  test.each([
    {
      label: "wrong folder path even when file name exists elsewhere",
      files: { "wiki/people/rex.md": noteDoc("Rex", "A friendly dog.") },
      body: "See [[wiki/places/rex]].",
      expectedTarget: "wiki/places/rex",
    },
    {
      label: "partial path when target note is absent",
      files: {},
      body: "See [[people/rex]].",
      expectedTarget: "people/rex",
    },
    {
      label: "partial path not at a folder boundary",
      files: { "wiki/people/rex.md": noteDoc("Rex", "A friendly dog.") },
      body: "See [[ople/rex]].",
      expectedTarget: "ople/rex",
    },
    {
      label: "relative parent path when target note is absent",
      files: {},
      body: "See [[../people/rex]].",
      expectedTarget: "../people/rex",
    },
    {
      label: "relative path that escapes above the wiki root",
      files: { "wiki/people/rex.md": noteDoc("Rex", "A friendly dog.") },
      body: "See [[../../../people/rex]].",
      expectedTarget: "../../../people/rex",
    },
  ])("reports dead wikilink for $label", ({ files, body, expectedTarget }) => {
    const folder = wikiFixture({
      ...files,
      "wiki/places/shed.md": noteDoc("Garden Shed", body),
    });

    const { exitCode, envelope } = runNoteCheck(["--wiki", folder]);

    expect(exitCode, envelope.message).toBe(3);
    expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_BROKEN_LINKS");
    expect(envelope.message).toContain(
      `[note] wiki/places/shed.md:7 [wikilink] Wikilink '${expectedTarget}' leads to no file in this wiki.`,
    );
  });

  test(
    "property check across generated wikilink forms: live forms pass and dead forms report exact counts",
    () => {
      const liveTokens = generateWikilinkTokens(
        [
          "rex",
          "kettle",
          "garden-shed",
          "people/rex",
          "../people/rex",
          "./kettle",
        ],
        [
          (value) => value.toLowerCase(),
          (value) => value.toUpperCase(),
          titleCase,
        ],
      );
      const deadTokens = generateWikilinkTokens(
        [
          "missing-dog",
          "lost-kettle",
          "ople/rex",
          "../../../people/rex",
          "../people/missing-dog",
        ],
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
