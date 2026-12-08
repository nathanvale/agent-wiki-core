import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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
    expect(readStringArray(data["foldDue"], "plan.foldDue")).toEqual([
      "2025-01",
      "2025-04",
      "2025-07",
      "2025-10",
    ]);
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
    "real-process chapter apply folds 2025 into collapsed [!success]- volume with ^v-2025 and left-note entries",
    async () => {
      const stateHome = newStateHome();
      const { wiki, notePath, cli } = await seedFourChaptersOf2025({
        stateHome,
      });
      const draftPath = writeDraftFile(buildFoldDraft({}));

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
        for (const entry of leftEntries) {
          expect(entry.plainText).not.toBeNull();
        }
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
});
