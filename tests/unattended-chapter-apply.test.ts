import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDraftWithFrontMatter,
  notDueClock,
  overwriteNoteFile,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
  setupNotDueSeededWiki,
  standingFactsWithExtraRow,
} from "./support/chapter-apply.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";
import {
  dataOf,
  expectOwnerRequired,
  ownerRequiredText,
  runRelationshipRoute,
  unattendedVariable,
} from "./support/unattended-runs.ts";

function applyArguments(wiki: string, draftPath: string): readonly string[] {
  return [
    "chapter",
    "apply",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ];
}

function repairArguments(wiki: string): readonly string[] {
  return [
    "chapter",
    "apply",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--repair",
  ];
}

async function appliedChapterWiki() {
  const fixture = await setupCleanFirstChapterWiki({
    includeStandingFacts: true,
  });
  const applied = await runChapterApplyInProcess(
    fixture.cli,
    fixture.wiki,
    fixture.draftPath,
  );
  expect(applied.exitCode, applied.envelope.message).toBe(0);
  return { ...fixture, clean: readFileSync(fixture.notePath) };
}

const draftRefusedByOption = ownerRequiredText(
  "chapter apply --draft",
  "option",
);
const draftRefusedByVariable = ownerRequiredText(
  "chapter apply --draft",
  "variable",
);

describe("chapter apply in unattended mode", () => {
  test(
    "--unattended --draft and WIKI_UNATTENDED alone refuse a clean first-chapter draft on DOMAIN_OWNER_REQUIRED with no byte changed; the same draft attended is written",
    async () => {
      const fixture = await setupCleanFirstChapterWiki({
        includeStandingFacts: true,
      });
      const folders = [fixture.stateHome, fixture.wiki];
      const before = bytesOfFolders(folders);
      const argv = applyArguments(fixture.wiki, fixture.draftPath);

      const byOption = runRelationshipRoute(fixture.stateHome, [
        ...argv,
        "--unattended",
      ]);
      expectOwnerRequired(byOption, draftRefusedByOption);
      const byVariable = runRelationshipRoute(
        fixture.stateHome,
        argv,
        unattendedVariable,
      );
      expectOwnerRequired(byVariable, draftRefusedByVariable);
      expect(bytesOfFolders(folders)).toEqual(before);

      const attended = runRelationshipRoute(fixture.stateHome, argv);
      expect(dataOf(attended)).toMatchObject({
        status: "written",
        record: "person_ada",
      });
      expect(bytesOfFolders(folders)).not.toEqual(before);
    },
    testTimeoutForCommands(6),
  );

  test(
    "a draft that changes only one standing fact is refused the same way, and attended its reply names Standing facts as the only heading written",
    async () => {
      const fixture = await setupNotDueSeededWiki();
      const draftPath = writeDraftFile(
        buildDraftWithFrontMatter(fixture.summary, [
          standingFactsWithExtraRow(
            "| Tea spot | Mint tea at the shed | 2026-04-12 | 2026-04-12 |",
          ),
          fixture.chapterBlock,
        ]),
      );
      const folders = [fixture.stateHome, fixture.wiki];
      const before = bytesOfFolders(folders);
      const argv = applyArguments(fixture.wiki, draftPath);
      const clock = { FIXTURE_WIKI_CLOCK: notDueClock };

      const byOption = runRelationshipRoute(
        fixture.stateHome,
        [...argv, "--unattended"],
        clock,
      );
      expectOwnerRequired(byOption, draftRefusedByOption);
      const byVariable = runRelationshipRoute(fixture.stateHome, argv, {
        ...clock,
        ...unattendedVariable,
      });
      expectOwnerRequired(byVariable, draftRefusedByVariable);
      expect(bytesOfFolders(folders)).toEqual(before);

      const attended = runRelationshipRoute(fixture.stateHome, argv, clock);
      expect(dataOf(attended)).toMatchObject({
        status: "written",
        headingsWritten: ["Standing facts"],
      });
    },
    testTimeoutForCommands(6),
  );

  test(
    "--unattended --repair, and --repair under WIKI_UNATTENDED, put a hand-edited approved chapter back exactly as --repair alone does",
    async () => {
      const unattended = await appliedChapterWiki();
      const attended = await appliedChapterWiki();
      const handEdit = (notePath: string, clean: Buffer) => {
        const edited = clean
          .toString("utf8")
          .replace(
            "We traded tomato seedlings on Saturday morning.",
            "We traded tomato seedlings on Saturday morninh.",
          );
        expect(edited).not.toBe(clean.toString("utf8"));
        overwriteNoteFile(notePath, edited);
      };

      handEdit(unattended.notePath, unattended.clean);
      handEdit(attended.notePath, attended.clean);
      const repairedUnattended = runRelationshipRoute(unattended.stateHome, [
        ...repairArguments(unattended.wiki),
        "--unattended",
      ]);
      const repairedAttended = runRelationshipRoute(
        attended.stateHome,
        repairArguments(attended.wiki),
      );
      const unattendedData = dataOf(repairedUnattended);
      expect(unattendedData).toMatchObject({ status: "repaired" });
      expect(unattendedData).toEqual(dataOf(repairedAttended));
      expect(readFileSync(unattended.notePath)).toEqual(unattended.clean);
      expect(readFileSync(attended.notePath)).toEqual(attended.clean);
      expect(unattended.clean).toEqual(attended.clean);

      handEdit(unattended.notePath, unattended.clean);
      const byVariable = runRelationshipRoute(
        unattended.stateHome,
        repairArguments(unattended.wiki),
        unattendedVariable,
      );
      expect(dataOf(byVariable)).toEqual(unattendedData);
      expect(readFileSync(unattended.notePath)).toEqual(unattended.clean);
    },
    testTimeoutForCommands(8),
  );
});
