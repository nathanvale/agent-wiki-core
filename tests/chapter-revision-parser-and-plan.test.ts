import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  type BlockEntry,
  type ObservedBlock,
  type SectionRead,
  nativeBlockHandle,
  surfaceRevision,
} from "../src/note-surface/rules.ts";
import { relationshipRulesFor } from "../src/relationship/rules.ts";
import { parseChapterProvenance } from "../src/relationship/section/provenance/rules.ts";
import { parseSummaryLine } from "../src/relationship/section/summary-line/rules.ts";
import { parseChapterTitle } from "../src/relationship/section/title/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  parseEnvelopeData,
  reopenProcessEnv,
  runChapterReopenInProcess,
  setupApprovedChapterForReopen,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import { chapterPlanPlainOmitFields } from "./support/chapter-revision.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { readObject } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { commandTimeoutMilliseconds } from "./support/wiki.ts";

const v1Seal = `v1:sha256:${"a".repeat(64)}`;
const revisionClock = "2026-06-10T12:00:00Z";
const revisionReason = "Late reflection clarified the spring visit.";
const baseProvenanceStem = [
  "window 2026-04-01 to 2026-04-30 Europe/Lisbon",
  "counted 1 text",
  "written episodes 1",
  "other episodes 0",
  "reflections 0",
  "coverage gaps none",
  "read-through 1",
  `evidence basis v2:sha256:${"b".repeat(64)}`,
  "claim evidence 1: chat:1",
].join("; ");

function independentSealOfNoteBlock(noteText: string): string {
  const lines = noteText.split("\n");
  const start = lines.findIndex((line) => line.startsWith("> [!success]- "));
  if (start < 0) throw new Error("Expected approved chapter callout");
  let end = start;
  while (end + 1 < lines.length && (lines[end + 1] ?? "").startsWith(">")) {
    end += 1;
  }
  if ((lines[end + 1] ?? "") === "" && (lines[end + 2] ?? "").startsWith("^")) {
    end += 2;
  }
  const sealedText = lines.slice(start, end + 1).join("\n");
  const digest = createHash("sha256").update(sealedText, "utf8").digest("hex");
  return `v1:sha256:${digest}`;
}

function sectionForChapter(input: {
  readonly heading: string;
  readonly summaryLine: string;
  readonly afterSummaryLines?: readonly string[];
  readonly claims?: readonly string[];
  readonly provenanceFields: string;
  readonly version?: number;
}): SectionRead {
  const plain = [
    `### ${input.heading}`,
    input.summaryLine,
    ...(input.afterSummaryLines ?? []),
    "",
    ...(input.claims ?? ["- Observed: Met for coffee in Lisbon."]),
  ].join("\n");
  const blockKey = input.heading.split(" · ")[0] ?? input.heading;
  const seal = `v1:sha256:${createHash("sha256").update(plain, "utf8").digest("hex")}`;
  const block: ObservedBlock = {
    key: blockKey,
    plain,
    sealedText: plain,
    appearance: { kind: "plain" },
    handle: nativeBlockHandle(),
    adapterKey: null,
  };
  const entry: BlockEntry = {
    seal,
    fields: input.provenanceFields,
    writtenAt: "2026-06-10T12:00:00Z",
    route: "chapter apply",
    version: input.version ?? 2,
  };
  return {
    note: {
      recordId: "person_ada",
      section: "Relationship",
      location: { label: "people/ada.md", href: null },
      revision: surfaceRevision(),
      context: {
        title: "Ada Mercer",
        headerFields: { family: "person", record_id: "person_ada" },
        headings: [{ name: "Relationship", hasContent: true }],
      },
      blocks: [block],
      findings: [],
    },
    entries: new Map([[blockKey, entry]]),
    leftNote: [],
    pending: null,
  };
}

describe("chapter revision parser and Spec C rules", () => {
  test("parses valid revised summary line, provenance tail, and keeps block key on moment title change", () => {
    const summary = parseSummaryLine(
      "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Owner · revised 10 Jun 2026",
      { isDraft: false },
    );
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;
    expect({
      firstLocalDate: summary.firstLocalDate,
      lastLocalDate: summary.lastLocalDate,
      counted: summary.counted,
      gapCount: summary.gapCount,
      attribution: summary.attribution,
      revisionKind: summary.revision.kind,
      revisedDate:
        summary.revision.kind === "revised"
          ? String(summary.revision.revisedDate)
          : null,
    }).toEqual({
      firstLocalDate: "2026-04-01",
      lastLocalDate: "2026-04-30",
      counted: { kinds: [{ count: 1, name: "text" }], otherCount: 0 },
      gapCount: 0,
      attribution: "Owner",
      revisionKind: "revised",
      revisedDate: "2026-06-10",
    });

    const provenance = parseChapterProvenance(
      `${baseProvenanceStem}; approved 2026-05-01 by Owner; revised 2026-06-10; replaces ${v1Seal}`,
      false,
    );
    expect(provenance.faults).toEqual([]);
    expect(provenance.revision.kind).toBe("revised");
    if (provenance.revision.kind !== "revised") return;
    expect(String(provenance.revision.revisedDate)).toBe("2026-06-10");
    expect(String(provenance.revision.replacesSeal)).toBe(v1Seal);

    const renamed = parseChapterTitle("2026-04 April · Spring travel");
    expect(renamed.kind).toBe("approved");
    expect(renamed.key).toBe("2026-04");
  });

  test("rejects each malformed revision provenance and draft summary form broken alone", () => {
    const revisedWithoutReplaces = parseChapterProvenance(
      `${baseProvenanceStem}; approved 2026-05-01 by Owner; revised 2026-06-10`,
      false,
    );
    expect(revisedWithoutReplaces.faults.map((f) => f.kind)).toEqual([
      "shape-provenance-missing-field",
    ]);

    const replacesWithoutRevised = parseChapterProvenance(
      `${baseProvenanceStem}; approved 2026-05-01 by Owner; replaces ${v1Seal}`,
      false,
    );
    expect(replacesWithoutRevised.faults.map((f) => f.kind)).toEqual([
      "shape-provenance-missing-field",
    ]);

    const badIsoDate = parseChapterProvenance(
      `${baseProvenanceStem}; approved 2026-05-01 by Owner; revised 2026-02-30; replaces ${v1Seal}`,
      false,
    );
    expect(badIsoDate.faults.map((f) => f.kind)).toEqual([
      "shape-provenance-malformed",
    ]);

    const badSeal = parseChapterProvenance(
      `${baseProvenanceStem}; approved 2026-05-01 by Owner; revised 2026-06-10; replaces not-a-seal`,
      false,
    );
    expect(badSeal.faults.map((f) => f.kind)).toEqual([
      "shape-provenance-malformed",
    ]);

    const draftProvenance = parseChapterProvenance(
      `${baseProvenanceStem}; revised 2026-06-10; replaces ${v1Seal}`,
      true,
    );
    expect(draftProvenance.faults.map((f) => f.kind)).toEqual([
      "shape-provenance-unknown-field",
      "shape-provenance-unknown-field",
    ]);

    const draftSummary = parseSummaryLine(
      "1 Apr to 15 Apr 2026 so far · 1 text · no gaps · not yet approved · revised 10 Jun 2026",
      { isDraft: true },
    );
    expect(draftSummary.ok).toBe(false);
  });

  test("enforces Revised because: presence, absence, Quote, Label, and summary-match rules", () => {
    const rules = relationshipRulesFor({
      ...defaultCombinedRelationshipSettings,
      labelWords: ["stubborn"],
    });
    const revisedFields = `${baseProvenanceStem}; approved 2026-05-01 by Owner; revised 2026-06-10; replaces ${v1Seal}`;
    const normalFields = `${baseProvenanceStem}; approved 2026-05-01 by Owner`;
    const revisedSummary =
      "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Owner · revised 10 Jun 2026";
    const normalSummary =
      "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Owner";

    expect(
      rules(
        sectionForChapter({
          heading: "2026-04 April · Spring travel",
          summaryLine: revisedSummary,
          afterSummaryLines: [`Revised because: ${revisionReason}`],
          provenanceFields: revisedFields,
        }),
      ),
    ).toEqual([]);

    expect(
      rules(
        sectionForChapter({
          heading: "2026-04 April · Spring travel",
          summaryLine: revisedSummary,
          provenanceFields: revisedFields,
        }),
      ).map((f) => f.kind),
    ).toEqual(["shape-revision-reason"]);

    expect(
      rules(
        sectionForChapter({
          heading: "2026-04 April · Spring travel",
          summaryLine: normalSummary,
          afterSummaryLines: [`Revised because: ${revisionReason}`],
          provenanceFields: normalFields,
          version: 1,
        }),
      ).map((f) => f.kind),
    ).toEqual(["shape-revision-reason"]);

    expect(
      rules(
        sectionForChapter({
          heading: "2026-04 April · Spring travel",
          summaryLine: revisedSummary,
          afterSummaryLines: [
            "Revised because: She seemed stubborn about plans.",
          ],
          provenanceFields: revisedFields,
        }),
      ).map((f) => f.kind),
    ).toEqual(["label-word"]);

    expect(
      rules(
        sectionForChapter({
          heading: "2026-04 April · Spring travel",
          summaryLine: revisedSummary,
          afterSummaryLines: [
            'Revised because: She wrote "we should definitely meet soon" in spring.',
          ],
          provenanceFields: revisedFields,
        }),
      ).map((f) => f.kind),
    ).toEqual(["quote-run"]);

    expect(
      rules(
        sectionForChapter({
          heading: "2026-04 April · Spring travel",
          summaryLine:
            "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Owner · revised 9 Jun 2026",
          afterSummaryLines: [`Revised because: ${revisionReason}`],
          provenanceFields: revisedFields,
        }),
      ).map((f) => f.kind),
    ).toEqual(["summary-mismatch"]);
  });
});

describe("chapter plan --revise <yyyy-mm>", () => {
  test("refuses without an open reopen request, naming chapter reopen in repair", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const res = await fixture.applyFixture.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--revise",
      fixture.chapterKey,
    ]);
    expect(res.kind).toBe("envelope");
    if (res.kind !== "envelope") return;
    expect(res.exitCode, res.envelope.message).toBe(3);
    expect(res.envelope.message).toContain(
      `chapter reopen --record person_ada --reference ${fixture.chapterKey} --because-file <path>`,
    );
  });

  test(
    "plans over the fixed in-force window with today's counts, late refersTo reflection, literal tails, proposedLines, and clean plain output",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const v1TargetSeal = independentSealOfNoteBlock(fixture.cleanNoteText);
      const rescuedLine = "- Observed: Remembered the ferry delay in Lisbon.";
      writeFileSync(
        fixture.notePath,
        fixture.cleanNoteText.replace(
          "> - Observed:",
          `> ${rescuedLine}\n> - Observed:`,
        ),
      );
      const fromEdit = await runChapterReopenInProcess(
        fixture.applyFixture.cli,
        [
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          fixture.chapterKey,
          "--from-edit",
        ],
      );
      expect(fromEdit.exitCode, fromEdit.envelope.message).toBe(0);

      const reasonPath = writeReasonFile(fixture.wiki, revisionReason);
      const opened = await runChapterReopenInProcess(fixture.applyFixture.cli, [
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--reference",
        fixture.chapterKey,
        "--because-file",
        reasonPath,
      ]);
      expect(opened.exitCode, opened.envelope.message).toBe(0);

      const juneCli = fixtureWiki({
        environment: { XDG_STATE_HOME: fixture.stateHome },
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          chapterLength: "monthly",
          clock: () => new Date(revisionClock),
        },
      });
      const beforeLate = await juneCli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--revise",
        fixture.chapterKey,
      ]);
      expect(beforeLate.kind).toBe("envelope");
      if (beforeLate.kind !== "envelope") return;
      expect(beforeLate.exitCode, beforeLate.envelope.message).toBe(0);
      const beforeData = readObject(
        beforeLate.envelope.result.data,
        "beforeLate",
        (value) => value,
      );
      expect(beforeData["reflections"]).toBe(0);

      await pushBatchInProcess(juneCli, fixture.wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-06-05T00:00:00Z",
          through: "2026-06-06T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "refl-late-april",
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:late-april",
            occurred: "2026-06-05T10:00:00Z",
            refersTo: { from: "2025-11-10", through: "2025-11-12" },
            text: "Remembered how warm the Lisbon lunch felt.",
          },
        ],
      });

      const env = reopenProcessEnv(fixture.stateHome, {
        FIXTURE_WIKI_CLOCK: revisionClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      });
      const jsonRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "plan",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--revise",
          fixture.chapterKey,
          "--json",
        ],
        env,
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      if (jsonRun.kind !== "exited") {
        throw new Error(`Expected exited json run, got ${jsonRun.kind}`);
      }
      expect(jsonRun.exitCode, jsonRun.stderr).toBe(0);
      const data = parseEnvelopeData(jsonRun.stdout, "chapter plan --revise");
      expect(data["window"]).toEqual({
        firstLocalDate: "2025-11-01",
        lastLocalDate: "2025-11-30",
        timeZone: "Europe/Lisbon",
      });
      expect(data["reflections"]).toBe(1);
      expect(data["rememberedLater"]).toBe(1);
      expect(data["summaryRevisionTail"]).toBe(" · revised 10 Jun 2026");
      expect(data["provenanceRevisionTail"]).toBe(
        `revised 2026-06-10; replaces ${v1TargetSeal}`,
      );
      expect(data["revisionReason"]).toBe(revisionReason);
      expect(data["originalApprovedDate"]).toBe("2026-05-15");
      expect(data["proposedLines"]).toEqual([rescuedLine]);
      expect(Object.hasOwn(data, "targetSeal")).toBe(false);
      expect(Object.hasOwn(data, "inForcePlain")).toBe(false);

      const plainRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "plan",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--revise",
          fixture.chapterKey,
        ],
        env,
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      if (plainRun.kind !== "exited") {
        throw new Error(`Expected exited plain run, got ${plainRun.kind}`);
      }
      expect(
        exitCodeOf(plainRun, "chapter plan --revise plain"),
        plainRun.stderr,
      ).toBe(0);
      expectPlainCovers(data, plainRun.stdout, {
        omit: [...chapterPlanPlainOmitFields, "reconfirm"],
        allowPlainLines: [
          /^Chapter revision plan for /,
          /^Status: /,
          /^Archetypes: /,
        ],
        context: "chapter plan --revise plain",
      });
      expectNoLeak(plainRun.stdout, [fixture.stateHome, "inForcePlain"], {
        context: "chapter plan --revise plain",
      });
      expect(readFileSync(fixture.notePath, "utf8")).toBe(
        fixture.cleanNoteText,
      );
    },
    { timeout: commandTimeoutMilliseconds * 3 },
  );
});
