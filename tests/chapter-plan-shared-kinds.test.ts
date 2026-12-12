import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { LinkGuard } from "../src/commands/mount.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runChapterPlanInProcess } from "./support/chapter-plan.ts";
import { readObject } from "./support/json.ts";
import { linkRefA } from "./support/link-guard.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import {
  patternPlanCli,
  patternPlanCliEnv,
  readPlanDataFromCliJson,
  updateAdaArchetypes,
  writePatternArchetypeTable,
  writePatternWeeklyLog,
} from "./support/pattern-detector.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import {
  assertZeroLeakAcrossOutputsAndState,
  makeSharedKindLogLine,
  twoApprovedChapters2025,
  writePersonNoteWithChapters,
} from "./support/shared-kinds.ts";
import {
  root,
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(8);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const sydneyClock = "2025-10-15T12:00:00Z";
const sydneyTimeZone = "Australia/Sydney";

function adaConflictLines() {
  return [
    makeSharedKindLogLine({
      id: "L1",
      date: "2025-01-15",
      record: "person_ada",
      kind: "conflict",
      what: "Ada tension in Q1.",
      evidence: "chat:a1",
    }),
    makeSharedKindLogLine({
      id: "L2",
      date: "2025-07-15",
      record: "person_ada",
      kind: "conflict",
      what: "Ada tension in Q3.",
      evidence: "chat:a2",
    }),
  ];
}

describe("chapter plan sharedKinds privacy, bounds, and deduplication", () => {
  test(
    "omits a high-privacy peer with older normal rows at normal target level with zero byte leaks while showing it at high target level",
    async () => {
      const peerRecordId = "person_b_sentinel_q9x4";
      const sentinelWhatFirst = "SENTINEL_B_WHAT_FIRST_8K2M";
      const sentinelWhatSecond = "SENTINEL_B_WHAT_SECOND_7P4N";
      const sentinels = [
        peerRecordId,
        sentinelWhatFirst,
        sentinelWhatSecond,
        "2025-W04",
        "2025-W28",
      ];
      const rowIdSentinels = ["L3", "L4"];
      const { wiki, stateHome } = await writeRecordedBlocks(
        twoApprovedChapters2025(),
      );
      writePatternArchetypeTable(wiki);
      writePersonNoteWithChapters({
        wiki,
        fileName: "b-sentinel.md",
        title: "B Sentinel",
        recordId: peerRecordId,
        archetypes: ["confidant"],
      });
      writePatternWeeklyLog(wiki, "2025", [
        ...adaConflictLines(),
        makeSharedKindLogLine({
          id: "L3",
          date: "2025-01-22",
          record: peerRecordId,
          kind: "conflict",
          what: sentinelWhatFirst,
          evidence: "chat:b1",
          level: "normal",
        }),
        makeSharedKindLogLine({
          id: "L4",
          date: "2025-07-09",
          record: peerRecordId,
          kind: "conflict",
          what: sentinelWhatSecond,
          evidence: "chat:b2",
          level: "normal",
        }),
      ]);

      const env = patternPlanCliEnv({
        stateHome,
        clock: sydneyClock,
        chapterLength: "quarterly",
        timeZone: sydneyTimeZone,
      });
      const args = [
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ];
      const cliOpts = {
        stateHome,
        clock: sydneyClock,
        chapterLength: "quarterly" as const,
        timeZone: sydneyTimeZone,
      };

      updateAdaArchetypes(wiki, ["confidant"]);
      const highInProc = readObject(
        await runChapterPlanInProcess(patternPlanCli(cliOpts), wiki),
        "highInProc",
        (data) => data,
      );
      expect(highInProc["sharedKinds"]).toEqual([
        {
          kind: "conflict",
          omitted: 0,
          records: [
            {
              recordId: peerRecordId,
              spanCount: 2,
              sightings: [
                {
                  id: "L3",
                  date: "2025-01-22",
                  week: "2025-W04",
                  spanId: "chapter:2025-01:2025-01-01..2025-03-31",
                  what: sentinelWhatFirst,
                  evidence: ["chat:b1"],
                },
                {
                  id: "L4",
                  date: "2025-07-09",
                  week: "2025-W28",
                  spanId: "chapter:2025-07:2025-07-01..2025-09-30",
                  what: sentinelWhatSecond,
                  evidence: ["chat:b2"],
                },
              ],
            },
          ],
        },
      ]);
      const highCliJson = spawnCliJson(consumerCliPath, args, {
        extraEnv: env,
      });
      expect(
        highCliJson.exitCode,
        `${highCliJson.stderr}${highCliJson.stdout}`,
      ).toBe(0);
      expect(highCliJson.stdout).toContain(peerRecordId);
      const highCliPlain = spawnCliPlain(consumerCliPath, args, {
        extraEnv: env,
      });
      expect(highCliPlain.exitCode, highCliPlain.stderr).toBe(0);
      expect(highCliPlain.stdout).toContain("Shared kinds:");
      expect(highCliPlain.stdout).toContain(peerRecordId);

      updateAdaArchetypes(wiki, ["mentor"]);
      const normalInProc = readObject(
        await runChapterPlanInProcess(patternPlanCli(cliOpts), wiki),
        "normalInProc",
        (data) => data,
      );
      expect(normalInProc["sharedKinds"]).toEqual([]);
      const normalCliJson = spawnCliJson(consumerCliPath, args, {
        extraEnv: env,
      });
      expect(
        normalCliJson.exitCode,
        `${normalCliJson.stderr}${normalCliJson.stdout}`,
      ).toBe(0);
      expect(
        readPlanDataFromCliJson(normalCliJson.stdout)["sharedKinds"],
      ).toEqual([]);
      const normalCliPlain = spawnCliPlain(consumerCliPath, args, {
        extraEnv: env,
      });
      expect(normalCliPlain.exitCode, normalCliPlain.stderr).toBe(0);
      expect(normalCliPlain.stdout).not.toContain("Shared kinds:");

      assertZeroLeakAcrossOutputsAndState({
        sentinels,
        rowIdSentinels,
        jsonStdout: normalCliJson.stdout,
        jsonStderr: normalCliJson.stderr,
        plainStdout: normalCliPlain.stdout,
        plainStderr: normalCliPlain.stderr,
        inProcessJson: JSON.stringify(normalInProc),
        stateHome,
      });
    },
    realProcessTimeout,
  );

  test(
    "excludes health kinds, silently omits unreadable records, and never calls LinkGuard even on cross-note links",
    async () => {
      const readablePeer = "person_bea_peer";
      const missingPeer = "person_missing_peer_z4r9";
      const { wiki, stateHome } = await writeRecordedBlocks(
        twoApprovedChapters2025(),
      );
      writePatternArchetypeTable(wiki);
      updateAdaArchetypes(wiki, ["mentor"]);
      writePersonNoteWithChapters({
        wiki,
        fileName: "bea-peer.md",
        title: "Bea Peer",
        recordId: readablePeer,
        archetypes: ["mentor"],
      });
      writePatternWeeklyLog(wiki, "2025", [
        ...adaConflictLines(),
        makeSharedKindLogLine({
          id: "L3",
          date: "2025-01-16",
          record: "person_ada",
          kind: "health",
          what: "Ada Q1 sleep note.",
          evidence: "chat:h1",
        }),
        makeSharedKindLogLine({
          id: "L4",
          date: "2025-07-16",
          record: "person_ada",
          kind: "health",
          what: "Ada Q3 sleep note.",
          evidence: "chat:h2",
        }),
        makeSharedKindLogLine({
          id: "L5",
          date: "2025-01-18",
          record: readablePeer,
          kind: "conflict",
          what: "Bea Q1 tension citing link.",
          evidence: `link:${linkRefA}`,
        }),
        makeSharedKindLogLine({
          id: "L6",
          date: "2025-07-18",
          record: readablePeer,
          kind: "conflict",
          what: "Bea Q3 tension.",
          evidence: "chat:b2",
        }),
        makeSharedKindLogLine({
          id: "L7",
          date: "2025-01-19",
          record: readablePeer,
          kind: "health",
          what: "Bea Q1 health note.",
          evidence: "chat:bh1",
        }),
        makeSharedKindLogLine({
          id: "L8",
          date: "2025-07-19",
          record: readablePeer,
          kind: "health",
          what: "Bea Q3 health note.",
          evidence: "chat:bh2",
        }),
        makeSharedKindLogLine({
          id: "L9",
          date: "2025-01-20",
          record: missingPeer,
          kind: "conflict",
          what: "Missing peer Q1 tension.",
          evidence: "chat:m1",
        }),
        makeSharedKindLogLine({
          id: "L10",
          date: "2025-07-20",
          record: missingPeer,
          kind: "conflict",
          what: "Missing peer Q3 tension.",
          evidence: "chat:m2",
        }),
      ]);

      let linkGuardCalls = 0;
      const recordingGuard: LinkGuard = () => {
        linkGuardCalls += 1;
        return Promise.resolve("link-only");
      };
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          timeZone: sydneyTimeZone,
          chapterLength: "quarterly",
          clock: () => new Date(sydneyClock),
          linkGuard: recordingGuard,
        },
      });
      const data = readObject(
        await runChapterPlanInProcess(cli, wiki, "person_ada"),
        "planData",
        (value) => value,
      );
      expect(linkGuardCalls).toBe(0);
      expect(data["sharedKinds"]).toEqual([
        {
          kind: "conflict",
          omitted: 0,
          records: [
            {
              recordId: readablePeer,
              spanCount: 2,
              sightings: [
                {
                  id: "L5",
                  date: "2025-01-18",
                  week: "2025-W03",
                  spanId: "chapter:2025-01:2025-01-01..2025-03-31",
                  what: "Bea Q1 tension citing link.",
                  evidence: [`link:${linkRefA}`],
                },
                {
                  id: "L6",
                  date: "2025-07-18",
                  week: "2025-W29",
                  spanId: "chapter:2025-07:2025-07-01..2025-09-30",
                  what: "Bea Q3 tension.",
                  evidence: ["chat:b2"],
                },
              ],
            },
          ],
        },
      ]);
      expectNoLeak(JSON.stringify(data), [missingPeer], {
        context: "unreadable peer omission",
      });
    },
    realProcessTimeout,
  );

  test(
    "caps each shared kind at 10 sorted records and reports omitted count in JSON and plain output",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks(
        twoApprovedChapters2025(),
      );
      writePatternArchetypeTable(wiki);
      updateAdaArchetypes(wiki, ["mentor"]);
      const lines: string[] = [...adaConflictLines()];
      let nextRow = 3;
      for (let index = 12; index >= 1; index -= 1) {
        const suffix = String(index).padStart(2, "0");
        const recordId = `person_peer_${suffix}`;
        writePersonNoteWithChapters({
          wiki,
          fileName: `peer-${suffix}.md`,
          title: `Peer ${suffix}`,
          recordId,
          archetypes: ["mentor"],
        });
        lines.push(
          makeSharedKindLogLine({
            id: `L${String(nextRow)}`,
            date: "2025-01-18",
            record: recordId,
            kind: "conflict",
            what: `Peer ${suffix} Q1 tension.`,
            evidence: `chat:p${suffix}a`,
          }),
          makeSharedKindLogLine({
            id: `L${String(nextRow + 1)}`,
            date: "2025-07-18",
            record: recordId,
            kind: "conflict",
            what: `Peer ${suffix} Q3 tension.`,
            evidence: `chat:p${suffix}b`,
          }),
        );
        nextRow += 2;
      }
      writePatternWeeklyLog(wiki, "2025", lines);

      const env = patternPlanCliEnv({
        stateHome,
        clock: sydneyClock,
        chapterLength: "quarterly",
        timeZone: sydneyTimeZone,
      });
      const args = [
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ];
      const cliJson = spawnCliJson(consumerCliPath, args, { extraEnv: env });
      expect(cliJson.exitCode, `${cliJson.stderr}${cliJson.stdout}`).toBe(0);
      const sharedKinds = readPlanDataFromCliJson(cliJson.stdout)[
        "sharedKinds"
      ];
      expect(Array.isArray(sharedKinds)).toBe(true);
      if (!Array.isArray(sharedKinds)) return;
      expect(sharedKinds.length).toBe(1);
      const firstKind = readObject(sharedKinds[0], "sharedKinds[0]", (v) => v);
      expect(firstKind["kind"]).toBe("conflict");
      expect(firstKind["omitted"]).toBe(2);
      const records = firstKind["records"];
      expect(Array.isArray(records)).toBe(true);
      if (!Array.isArray(records)) return;
      expect(
        records.map(
          (entry, idx) =>
            readObject(entry, `records[${String(idx)}]`, (v) => v)["recordId"],
        ),
      ).toEqual(
        Array.from(
          { length: 10 },
          (_, idx) => `person_peer_${String(idx + 1).padStart(2, "0")}`,
        ),
      );

      const cliPlain = spawnCliPlain(consumerCliPath, args, { extraEnv: env });
      expect(cliPlain.exitCode, cliPlain.stderr).toBe(0);
      expect(cliPlain.stdout).toContain("Shared kinds:");
      expect(cliPlain.stdout).toContain("- conflict (2 omitted)");
      expect(cliPlain.stdout).not.toContain("person_peer_11");
      expect(cliPlain.stdout).not.toContain("person_peer_12");
    },
    realProcessTimeout,
  );
});
