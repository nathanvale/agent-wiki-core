import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDraftWithFrontMatter,
  overwriteNoteFile,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  setupCleanFirstChapterWiki,
  standingFactsWithExtraRow,
} from "./support/chapter-apply.ts";
import {
  chapterApplyArgs,
  runChapterApplyCrash,
} from "./support/chapter-apply-settle.ts";
import { buildChapterBlock, writeDraftFile } from "./support/draft-audit.ts";
import { unfinishedCountIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { blockPutArgv } from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const handEditedLine = "> - **Owner note:** Hand-edited unmapped brief line.";

const briefChangedFinding = {
  path: "wiki/people/ada-mercer.md",
  check: "view",
  kind: "view-differs",
  detail:
    "The story so far changed on person_ada. Run: brief refresh --wiki <root> --record person_ada --rescue",
};

function markedBlockText(noteText: string, blockKey: string): string {
  const begin = `<!-- BEGIN:agent-wiki-core-block ${blockKey} -->`;
  const end = `<!-- END:agent-wiki-core-block ${blockKey} -->`;
  const start = noteText.indexOf(begin);
  const stop = noteText.indexOf(end);
  if (start < 0 || stop < start) {
    throw new Error(`Expected marked block "${blockKey}" in the note.`);
  }
  return noteText.slice(start, stop + end.length);
}

function handEditBrief(notePath: string): void {
  const before = readFileSync(notePath, "utf8");
  const after = before.replace(
    "> - **Next:** Nothing booked yet",
    `> - **Next:** Nothing booked yet\n${handEditedLine}`,
  );
  if (after === before) throw new Error("Expected the brief Next line.");
  overwriteNoteFile(notePath, after);
}

async function appliedCleanWiki() {
  const fixture = await setupCleanFirstChapterWiki({
    includeStandingFacts: true,
  });
  const first = await runChapterApplyInProcess(
    fixture.cli,
    fixture.wiki,
    fixture.draftPath,
  );
  expect(first.exitCode, first.envelope.message).toBe(0);
  const chapterBlock = buildChapterBlock({
    heading: `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
    summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
    claims: ["- Observed: We traded tomato seedlings on Saturday morning."],
    provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${fixture.closingDay} by Ada`,
  });
  const updatedDraftPath = writeDraftFile(
    buildDraftWithFrontMatter(fixture.draftSummary, [
      standingFactsWithExtraRow(
        "| Bench | South gate wooden bench | 2026-04-12 | 2026-04-12 |",
      ),
      chapterBlock,
    ]),
  );
  return { ...fixture, updatedDraftPath };
}

async function applyData(
  fixture: Pick<Awaited<ReturnType<typeof appliedCleanWiki>>, "cli" | "wiki">,
  draftPath: string,
) {
  const outcome = await runChapterApplyInProcess(
    fixture.cli,
    fixture.wiki,
    draftPath,
  );
  expect(
    outcome.exitCode,
    `${outcome.envelope.result.causeCode}: ${outcome.envelope.message}`,
  ).toBe(0);
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
  return readObject(outcome.envelope.result.data, "applyData", (r) => r);
}

describe("Spec U ticket 2 AC 9: chapter apply keeps a hand-edited generated block", () => {
  test("a write over a hand-edited brief keeps its bytes, carries view-differs and completes its effect", async () => {
    const fixture = await appliedCleanWiki();
    handEditBrief(fixture.notePath);
    const editedText = readFileSync(fixture.notePath, "utf8");

    expect(await applyData(fixture, fixture.updatedDraftPath)).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: ["Standing facts"],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
      findings: [briefChangedFinding],
    });
    const writtenText = readFileSync(fixture.notePath, "utf8");
    expect(markedBlockText(writtenText, "The story so far")).toBe(
      markedBlockText(editedText, "The story so far"),
    );
    expect(markedBlockText(writtenText, "Coming up")).toBe(
      markedBlockText(editedText, "Coming up"),
    );
    expect(writtenText).toContain("| Bench | South gate wooden bench |");
  });

  test("the same draft again on a hand-edited brief replies unchanged and changes no byte", async () => {
    const fixture = await appliedCleanWiki();
    handEditBrief(fixture.notePath);
    const editedBytes = readFileSync(fixture.notePath);

    expect(await applyData(fixture, fixture.draftPath)).toEqual({
      status: "unchanged",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
      findings: [briefChangedFinding],
    });
    expect(readFileSync(fixture.notePath)).toEqual(editedBytes);
  });

  test(
    "an after-rename crash over a hand-edited brief settles on the next run as unchanged",
    async () => {
      const fixture = await appliedCleanWiki();
      handEditBrief(fixture.notePath);
      const editedText = readFileSync(fixture.notePath, "utf8");

      const crashed = runChapterApplyCrash(
        fixture.stateHome,
        chapterApplyArgs(fixture.wiki, fixture.updatedDraftPath),
        "after-rename",
      );
      expect(crashed.killed).toBe(true);
      expect(await unfinishedCountIn(fixture.stateHome)).toBe(1);

      expect(await applyData(fixture, fixture.updatedDraftPath)).toEqual({
        status: "unchanged",
        record: "person_ada",
        headingsWritten: [],
        chapterKey: null,
        location: "wiki/people/ada-mercer.md",
        findings: [briefChangedFinding],
      });
      expect(await unfinishedCountIn(fixture.stateHome)).toBe(0);
      const settledText = readFileSync(fixture.notePath, "utf8");
      expect(markedBlockText(settledText, "The story so far")).toBe(
        markedBlockText(editedText, "The story so far"),
      );
      expect(settledText).toContain("| Bench | South gate wooden bench |");
      const familyCheck = await fixture.cli.inProcess([
        "family",
        "check",
        "--wiki",
        fixture.wiki,
      ]);
      expect(familyCheck.kind).toBe("envelope");
      if (familyCheck.kind !== "envelope") return;
      expect(
        readFamilyCheckFindings(familyCheck.envelope.result.data).map(
          (finding) => [finding.check, finding.kind],
        ),
      ).toEqual([
        ["view", "view-differs"],
        ["relationship", "read-model-evidence-missing"],
      ]);
    },
    testTimeoutForCommands(3),
  );

  test("chapter apply --repair leaves both generated blocks byte for byte", async () => {
    const fixture = await appliedCleanWiki();
    const noteBefore = readFileSync(fixture.notePath, "utf8");
    overwriteNoteFile(
      fixture.notePath,
      noteBefore
        .replace(
          "> - **Next:** Nothing booked yet",
          "> - **Next:** Hand-edited brief during repair.",
        )
        .replace(
          "We traded tomato seedlings on Saturday morning.",
          "We traded tomato seedlings on Saturday morninh.",
        ),
    );
    const tamperedText = readFileSync(fixture.notePath, "utf8");

    const repaired = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(repaired.exitCode, repaired.envelope.message).toBe(0);
    const noteAfter = readFileSync(fixture.notePath, "utf8");
    expect(noteAfter).toContain(
      "We traded tomato seedlings on Saturday morning.",
    );
    expect(markedBlockText(noteAfter, "The story so far")).toBe(
      markedBlockText(tamperedText, "The story so far"),
    );
    expect(markedBlockText(noteAfter, "Coming up")).toBe(
      markedBlockText(noteBefore, "Coming up"),
    );
  });

  test("a sealed legacy brief with no read field is rebuilt in the same write, without rescue", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStandingFacts: true,
    });
    const seeded = await fixture.cli.inProcess(
      blockPutArgv(fixture.wiki, {
        key: "The story so far",
        plain: "### The story so far\n\n- **Next:** Saturday coffee.",
        appearance: "command",
        fields: "claim evidence 1: chat:1",
      }),
    );
    expect(seeded.kind).toBe("envelope");
    if (seeded.kind !== "envelope") return;
    expect(seeded.exitCode, seeded.envelope.message).toBe(0);

    const data = await applyData(fixture, fixture.draftPath);
    expect(data["headingsWritten"]).toEqual([
      "The story so far",
      "Coming up",
      "Standing facts",
      `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
    ]);
    expect(data["findings"]).toBeUndefined();
    const noteText = readFileSync(fixture.notePath, "utf8");
    expect(noteText).not.toContain("Saturday coffee.");
    expect(markedBlockText(noteText, "The story so far")).toContain(
      "> - **Next:** Nothing booked yet",
    );
  });
});
