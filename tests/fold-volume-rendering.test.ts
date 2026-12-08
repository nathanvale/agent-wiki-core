import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { chapterKeyOf } from "../src/relationship/section/title/rules.ts";
import { readStoredBlockVersions } from "../src/shared/item-store/block-read.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  buildFoldDraft,
  seedFourChaptersOf2025,
  sydneyNewYearClock,
} from "./support/fold-volume.ts";
import { readObject, readString, readStringArray } from "./support/json.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

describe("spec K ticket 3 AC 1: local-time foldDue boundary and real-process fold", () => {
  test("foldDue uses wiki local time zone (not UTC) and excludes current-year and hand-kept chapters", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedFourChaptersOf2025({
      stateHome,
      includeHandKept2024: true,
      include2026Chapter: true,
    });

    const run = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const data = readObject(run.envelope.result.data, "plan.data", (r) => r);
    expect(data["due"]).toBe(false);
    const foldDue = readStringArray(data["foldDue"], "plan.foldDue");
    expect(foldDue).toEqual(["2025-01", "2025-04", "2025-07", "2025-10"]);
    expect(foldDue).not.toContain("2026-01");
    const stems = readRecordsArray(data["volumeStems"], "plan.volumeStems");
    expect(stems).toHaveLength(1);
    expect(readString(stems[0]?.["titlePrefix"], "titlePrefix")).toBe(
      "2025 · volume, 4 chapters",
    );
    expect(readString(stems[0]?.["summaryStem"], "summaryStem")).toBe(
      "1 Jan to 31 Dec 2025 · 4 approved chapters folded on 1 Jan 2026.",
    );
  });

  test(
    "real-process chapter apply folds 2025 into collapsed [!success]- volume, keeps 2026-01 byte-identical, and stores exact left-note plainText",
    async () => {
      const stateHome = newStateHome();
      const { wiki, notePath, cli, chapters2025PlainByKey, chapter2026Plain } =
        await seedFourChaptersOf2025({
          stateHome,
          include2026Chapter: true,
        });
      if (chapter2026Plain === null) {
        throw new Error("Expected 2026-01 chapter plain text.");
      }
      const noteBefore = readFileSync(notePath, "utf8");
      const chapter2026Anchor = "^c-2026-01";
      const chapter2026Start = noteBefore.indexOf(
        "> [!success] 2026-01 Q1 Jan to Mar · New year walks",
      );
      const chapter2026End =
        noteBefore.indexOf(chapter2026Anchor, chapter2026Start) +
        chapter2026Anchor.length;
      const rendered2026Before = noteBefore.slice(
        chapter2026Start,
        chapter2026End,
      );
      const draftPath = writeDraftFile(
        buildFoldDraft({ kept2026Block: chapter2026Plain }),
      );

      const applied = runConsumerCli(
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
        undefined,
        {
          XDG_STATE_HOME: stateHome,
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "Australia/Sydney",
          FIXTURE_WIKI_CLOCK: sydneyNewYearClock,
          FIXTURE_WIKI_CHAPTER_LENGTH: "quarterly",
        },
      );
      expect(applied.exitCode, applied.envelope.message).toBe(0);

      const noteText = readFileSync(notePath, "utf8");
      expect(noteText).toContain(
        "> [!success]- 2025 · volume, 4 chapters · The move to Brampton Bay",
      );
      expect(noteText).toContain("^v-2025");
      expect(noteText).not.toContain("^c-2025-07");
      expect(noteText).toContain(chapter2026Anchor);
      expect(noteText).toContain(rendered2026Before);

      const stored = readStoredBlockVersions({
        cli: "fixture-wiki",
        environment: { XDG_STATE_HOME: stateHome },
        wikiRoot: wiki,
        recordId: "person_ada",
        section: "Relationship",
      });
      expect(stored.kind).toBe("ok");
      if (stored.kind === "ok") {
        const leftEntries = stored.entries.filter(
          (entry) => entry.state === "left-note",
        );
        expect(leftEntries).toHaveLength(4);
        const leftPlainByKey = Object.fromEntries(
          leftEntries.map((entry) => [
            chapterKeyOf(entry.blockKey) ?? entry.blockKey,
            entry.plainText,
          ]),
        );
        expect(leftPlainByKey).toEqual(chapters2025PlainByKey);
      }

      const familyRun = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(familyRun.kind).toBe("envelope");
      if (familyRun.kind === "envelope") {
        expect(readFamilyCheckFindings(familyRun.envelope.result.data)).toEqual(
          [],
        );
      }

      const noteCheck = await cli.inProcess(["note", "check", "--wiki", wiki]);
      expect(noteCheck.kind).toBe("envelope");
      if (noteCheck.kind === "envelope") {
        expect(noteCheck.exitCode, noteCheck.envelope.message).toBe(0);
      }
    },
    realProcessTimeout,
  );

  test("chapter plan advances cursor to 2026 Q1 after all 2025 chapters are folded with no 2026 chapter in the note", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedFourChaptersOf2025({
      stateHome,
      include2026Chapter: false,
    });
    const draftPath = writeDraftFile(buildFoldDraft({}));
    const applied = await cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind === "envelope") {
      expect(applied.exitCode, applied.envelope.message).toBe(0);
    }

    const planRun = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    expect(planRun.exitCode, planRun.envelope.message).toBe(0);
    const data = readObject(
      planRun.envelope.result.data,
      "plan.data",
      (r) => r,
    );
    const windowObj = readObject(data["window"], "plan.window", (r) => r);
    expect(readString(data["chapterKey"], "plan.chapterKey")).toBe("2026-01");
    expect(
      readString(windowObj["firstLocalDate"], "window.firstLocalDate"),
    ).toBe("2026-01-01");
    expect(data["due"]).toBe(false);
    expect(readString(data["dueOn"], "plan.dueOn")).toBe("2026-04-01");
  });
});
