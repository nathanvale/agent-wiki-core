import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  chapterApplyPlainLines,
  findingsRefusalText,
} from "../src/relationship/chapter-apply/plain/rules.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  buildDraftWithFrontMatter,
  draftAuditClock,
  overwriteNoteFile,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const realProcessTimeout = testTimeoutForCommands(6);

function runApplyDraftPlain(
  wiki: string,
  draftPath: string,
  stateHome: string,
) {
  return spawnCliPlain(
    consumerCliPath,
    [
      "chapter",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ],
    {
      extraEnv: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: draftAuditClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      },
    },
  );
}

function readSealLeakValues(stateHome: string) {
  const store = readItemStore(storeSelectionIn(stateHome));
  const seals =
    store.kind === "ok"
      ? store.value.blockEntries.map((entry) => entry.seal)
      : [];
  return [
    { label: "locator", value: "chat:1" },
    ...seals.map((seal, index) => ({
      label: `seal[${String(index)}]`,
      value: seal,
    })),
  ];
}

describe("spec O plain output", () => {
  test(
    "prints every finding on real-process stderr for multi-chapter seal refusals and real { fault } refusals through chapter apply",
    async () => {
      const multi = await setupTwoChapterDraftAuditWiki();
      const notePath = join(multi.wiki, "wiki/people/ada-mercer.md");
      const originalNote = readFileSync(notePath, "utf8");
      const tamperedBoth = originalNote.replaceAll(
        "We met twice for coffee after the August mix-up.",
        "We met three times for coffee after the August mix-up.",
      );
      expect(tamperedBoth).not.toBe(originalNote);
      overwriteNoteFile(notePath, tamperedBoth);

      const multiDraftPath = writeDraftFile(
        buildDraftWithFrontMatter(
          "Ada is a friend from the allotment garden.",
          [multi.validNewBlock, multi.marchPlain, multi.febPlain],
        ),
      );
      const multiSealJson = await runChapterApplyInProcess(
        multi.cli,
        multi.wiki,
        multiDraftPath,
      );
      expect(multiSealJson.exitCode, multiSealJson.envelope.message).toBe(3);
      expect(multiSealJson.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const multiSealReal = runApplyDraftPlain(
        multi.wiki,
        multiDraftPath,
        multi.stateHome,
      );
      expect(multiSealReal.exitCode, multiSealReal.stderr).toBe(3);
      expect(multiSealReal.stdout).toBe("Diagnostics: no log file\n");
      for (const expectedText of [
        "- (seal-broken):",
        "2026-03",
        "2026-02",
        "Put back what the command wrote.",
        "[DOMAIN_WIKI_WRITE_REFUSED]",
      ]) {
        expect(multiSealReal.stderr).toContain(expectedText);
      }
      expect(multiSealReal.stderr).not.toContain(
        "fix the seal-broken finding in the draft",
      );
      expect(multiSealReal.stderr).not.toContain("  ");
      const multiSealRepair =
        "Fix every finding or fault named in the refusal and run chapter apply again.";
      expect(multiSealJson.envelope.result.repairAction).toBe(multiSealRepair);
      expect(multiSealReal.stderr).toContain(`\nRepair: ${multiSealRepair}\n`);
      expectPlainCovers(
        multiSealJson.envelope.result.data,
        multiSealReal.stderr,
        {
          omit: ["findings[].check", "findings[].path"],
          allowPlainValues: ["2"],
          allowPlainLines: [`Repair: ${multiSealRepair}`],
          context: "multi-chapter seal refusal real process",
        },
      );
      expectNoLeak(
        `${multiSealReal.stdout}\n${multiSealReal.stderr}`,
        readSealLeakValues(multi.stateHome),
        { context: "multi-chapter seal refusal real process" },
      );

      const faultFixture = await setupCleanFirstChapterWiki({
        includeStandingFacts: true,
      });
      const tablePath = join(faultFixture.wiki, "family-table.json");
      const rawTable = readFileSync(tablePath, "utf8");
      const ownerTable = rawTable.replace(
        '"name": "last_chapter",\n          "valueType": "text",\n          "required": false,\n          "pattern": "^\\\\d{4}-(0[1-9]|1[0-2])$",\n          "writer": "chapter apply"',
        '"name": "last_chapter",\n          "valueType": "text",\n          "required": false,\n          "pattern": "^\\\\d{4}-(0[1-9]|1[0-2])$",\n          "writer": "owner"',
      );
      expect(ownerTable).not.toBe(rawTable);
      writeFileSync(tablePath, ownerTable, "utf8");

      const faultJson = await runChapterApplyInProcess(
        faultFixture.cli,
        faultFixture.wiki,
        faultFixture.draftPath,
      );
      expect(faultJson.exitCode, faultJson.envelope.message).toBe(3);
      expect(faultJson.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const faultData = readObject(
        faultJson.envelope.result.data,
        "fault refusal data",
        (record) => record,
      );
      const faultEntry = readObject(
        faultData["fault"],
        "fault entry",
        (record) => record,
      );
      expect(faultEntry["kind"]).toBe("invalid-edit");

      const faultReal = runApplyDraftPlain(
        faultFixture.wiki,
        faultFixture.draftPath,
        faultFixture.stateHome,
      );
      expect(faultReal.exitCode, faultReal.stderr).toBe(3);
      expect(faultReal.stdout).toBe("Diagnostics: no log file\n");
      expect(faultReal.stderr).toContain("(invalid-edit)");
      expect(faultReal.stderr).toContain("Repair:");
      expect(faultReal.stderr).toContain("[DOMAIN_WIKI_WRITE_REFUSED]");
      expectPlainCovers(faultJson.envelope.result.data, faultReal.stderr, {
        context: "fault refusal real process",
      });
      expectNoLeak(
        `${faultReal.stdout}\n${faultReal.stderr}`,
        [{ label: "locator", value: "chat:1" }],
        { context: "fault refusal real process" },
      );
    },
    realProcessTimeout,
  );

  test("formats { fault } refusals, superseded IDs, and generated finding classes without double spaces and with a Repair on every finding line", () => {
    const faultLines = chapterApplyPlainLines({
      result: {
        data: {
          fault: {
            kind: "conflict",
            repair: "Read the section again and retry chapter apply.",
          },
        },
      },
    });
    expect(faultLines).toEqual([
      "- (conflict): Repair: Read the section again and retry chapter apply.",
    ]);
    expectPlainCovers(
      {
        fault: {
          kind: "conflict",
          repair: "Read the section again and retry chapter apply.",
        },
      },
      faultLines.join("\n"),
      { context: "fault refusal plain lines" },
    );

    const supersededWritten = chapterApplyPlainLines({
      result: {
        superseded: ["op-101", "op-102"],
        data: {
          status: "written",
          record: "person_ada",
          headingsWritten: ["The story so far"],
          chapterKey: null,
          location: "wiki/people/ada-mercer.md",
        },
      },
    });
    expect(supersededWritten[0]).toContain("op-101, op-102");
    expect(supersededWritten).toContain("Chapter: none");
    expect(supersededWritten).toContain("Location: wiki/people/ada-mercer.md");

    const generatedFindings = [
      {
        check: "relationship",
        kind: "label-word",
        line: 12,
        detail: 'Label word "flaky" labels a person.',
      },
      {
        check: "draft-audit",
        kind: "new-chapter-too-soon",
        line: 5,
        detail:
          "Chapter is not due until 2026-06-01. Repair: wait until 2026-06-01.",
      },
      {
        check: "seal",
        kind: "seal-broken",
        detail:
          "chapter 2026-04 changed after approval. Repair: run chapter apply --repair.",
      },
      {
        check: "relationship",
        kind: "quote-run",
        detail: "Double-quoted run of four or more words.",
      },
    ];
    const findingLines = chapterApplyPlainLines({
      result: { data: { findings: generatedFindings } },
    });
    expect(findingLines).toHaveLength(generatedFindings.length);
    for (const line of findingLines) {
      expect(line).not.toContain("  ");
      expect(line).toContain("Repair:");
    }

    const manyFindings = Array.from({ length: 30 }, (_, index) => ({
      check: "relationship",
      kind: "label-word",
      line: index + 10,
      detail: `Label word "flaky-${String(index)}" labels a person in draft claim number ${String(index)}.`,
    }));
    const bounded = findingsRefusalText(
      "Draft audit refused with 30 findings",
      manyFindings,
      "Draft audit refused. Repair: fix every finding.",
    );
    expect(bounded.length).toBeLessThanOrEqual(1800);
    expect(bounded).toContain("more (use --json for all).");
    expect(bounded).toContain("Repair:");
    expect(bounded).not.toContain("  ");
    expect(bounded).not.toContain("\n");
  });

  test("preserves explicit seal repair actions without appending draft-fix guidance", () => {
    const sealFindings = [
      {
        check: "seal",
        kind: "seal-broken",
        detail:
          "Chapter 2026-04 changed after approval on Ada Mercer. Run: chapter apply --repair",
      },
      {
        check: "seal",
        kind: "seal-broken",
        detail:
          "The story so far changed on Ada Mercer. Put back what the command wrote.",
      },
      {
        check: "seal",
        kind: "seal-broken",
        detail:
          "The story so far changed on Ada Mercer. Remove it and run: brief refresh",
      },
    ];
    const lines = chapterApplyPlainLines({
      result: { data: { findings: sealFindings } },
    });
    expect(lines).toEqual([
      "- (seal-broken): Chapter 2026-04 changed after approval on Ada Mercer. Run: chapter apply --repair",
      "- (seal-broken): The story so far changed on Ada Mercer. Put back what the command wrote.",
      "- (seal-broken): The story so far changed on Ada Mercer. Remove it and run: brief refresh",
    ]);
    for (const line of lines) {
      expect(line).not.toContain("fix the seal-broken finding in the draft");
    }
    const refusal = findingsRefusalText(
      "Approved chapter seal check refused with 1 finding",
      [sealFindings[0]],
      "An approved chapter no longer matches its seal. Repair: run chapter apply --repair.",
    );
    expect(refusal).toContain("Run: chapter apply --repair");
    expect(refusal).not.toContain("fix the seal-broken finding in the draft");
  });
});
