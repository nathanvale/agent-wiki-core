import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectLogRowsByPrivacy } from "../src/relationship/privacy/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { parseWeeklyLogFileKey } from "../src/shared/local-day/rules.ts";
import {
  parseJson,
  readNumber,
  readObject,
  readString,
} from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";
import {
  highRowFactName,
  highRowSentinel,
  highRowWhat,
  seedWikiWithNormalAndHighRows,
  setAdaArchetype,
  withheldClock,
} from "./support/withheld-rows.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const processTimeout = testTimeoutForCommands(8);

function realEnv(stateHome: string): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: withheldClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  };
}

function readEnvelopeData(stdout: string): Record<string, unknown> {
  return readObject(parseJson(stdout, "envelope"), "envelope", (envelope) => {
    const result = readObject(
      envelope["result"],
      "envelope.result",
      (fields) => fields,
    );
    return readObject(
      result["data"],
      "envelope.result.data",
      (fields) => fields,
    );
  });
}

describe("spec M ticket 2: projectLogRowsByPrivacy unit contract", () => {
  test("splits visible and withheld rows, strips withheld fields to id/date/kind, unions citedLocators, and preserves totalRowCount", () => {
    const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
    const fileKey = parseWeeklyLogFileKey("2026");
    if (path === null || fileKey === null) throw new Error("Invalid fixture.");
    const parsed = parseWeeklyLogFiles([
      {
        path,
        fileKey,
        text: `${[
          weeklyLogHeader,
          cleanDraftRow({
            id: "L1",
            date: "2026-05-05",
            week: "2026-W19",
            kind: "booking",
            what: "Normal lunch.",
            evidence: "chat:normal-1",
            level: "normal",
          }),
          cleanDraftRow({
            id: "L2",
            date: "2026-05-06",
            week: "2026-W19",
            kind: "plan",
            what: highRowWhat,
            event: "2026-06-15",
            evidence: "chat:high-secret-1",
            level: "high",
          }),
        ].join("\n")}\n`,
      },
    ]);
    const projection = projectLogRowsByPrivacy({
      rows: parsed.rows,
      noteLevel: "normal",
    });

    expect(projection.visible.map((row) => String(row.id))).toEqual(["L1"]);
    expect(projection.withheld).toHaveLength(1);
    const withheld = projection.withheld[0];
    expect(withheld).toBeDefined();
    if (withheld !== undefined) {
      expect(Object.keys(withheld).toSorted()).toEqual(["date", "id", "kind"]);
      expect(String(withheld.id)).toBe("L2");
      expect(String(withheld.date)).toBe("2026-05-06");
      expect(withheld.kind).toEqual({ kind: "core", name: "plan" });
    }
    expect([...projection.withheldIds].map(String)).toEqual(["L2"]);
    expect([...projection.citedLocators].toSorted()).toEqual([
      "chat:high-secret-1",
      "chat:normal-1",
    ]);
    expect(projection.totalRowCount).toBe(2);
  });
});

describe("spec M ticket 2: positive control at high and zero-leak withheld projection at normal", () => {
  test(
    "positive control at noteLevel high includes the high row in comingUp, counts, uncitedFactRows, and sets draftLevel high",
    async () => {
      const seeded = await seedWikiWithNormalAndHighRows();
      const env = realEnv(seeded.stateHome);

      const logJson = spawnCliPlain(
        consumerCliPath,
        [
          "weekly-log",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--json",
        ],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(logJson.exitCode, `${logJson.stderr}${logJson.stdout}`).toBe(0);
      const logData = readEnvelopeData(logJson.stdout);
      expect(readString(logData["draftLevel"], "draftLevel")).toBe("high");
      expect(logData["withheldRows"]).toEqual([]);
      expect(logJson.stdout).toContain(highRowSentinel);
      const counts = readObject(
        logData["counts"],
        "counts",
        (fields) => fields,
      );
      const chapterWindow = readObject(
        counts["chapterWindow"],
        "chapterWindow",
        (fields) => fields,
      );
      expect(readNumber(chapterWindow["total"], "chapterWindow.total")).toBe(2);

      const chapterJson = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--json",
        ],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(
        chapterJson.exitCode,
        `${chapterJson.stderr}${chapterJson.stdout}`,
      ).toBe(0);
      const chapterData = readEnvelopeData(chapterJson.stdout);
      expect(readString(chapterData["draftLevel"], "draftLevel")).toBe("high");
      expect(chapterData["withheldRows"]).toEqual([]);
      expect(chapterJson.stdout).toContain(highRowSentinel);
      expect(
        readString(chapterData["provenanceStem"], "provenanceStem"),
      ).toContain("log rows 2 through L2");

      const logPlain = spawnCliPlain(
        consumerCliPath,
        ["weekly-log", "plan", "--wiki", seeded.wiki, "--record", "person_ada"],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(logPlain.exitCode, logPlain.stderr).toBe(0);
      expect(logPlain.stdout).toContain("Draft level: high");
      expect(logPlain.stdout).toContain(highRowSentinel);

      const chapterPlain = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", seeded.wiki, "--record", "person_ada"],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(chapterPlain.exitCode, chapterPlain.stderr).toBe(0);
      expect(chapterPlain.stdout).toContain("Draft level: high");
      expect(chapterPlain.stdout).toContain(highRowSentinel);
    },
    processTimeout,
  );

  test(
    "at noteLevel normal, weekly-log plan withholds L2 with zero sentinel leaks in JSON and plain real CLI output",
    async () => {
      const seeded = await seedWikiWithNormalAndHighRows();
      setAdaArchetype(seeded.wiki, "normal-layer");
      const env = realEnv(seeded.stateHome);

      const jsonRun = spawnCliPlain(
        consumerCliPath,
        [
          "weekly-log",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--json",
        ],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(jsonRun.exitCode, `${jsonRun.stderr}${jsonRun.stdout}`).toBe(0);
      expect(jsonRun.stdout + jsonRun.stderr).not.toContain(highRowSentinel);
      expect(jsonRun.stdout + jsonRun.stderr).not.toContain(highRowFactName);
      const data = readEnvelopeData(jsonRun.stdout);
      expect(readString(data["draftLevel"], "draftLevel")).toBe("normal");
      expect(data["withheldRows"]).toEqual([
        { id: "L2", date: seeded.rowDate, kind: "plan" },
      ]);
      const counts = readObject(data["counts"], "counts", (fields) => fields);
      const chapterWindow = readObject(
        counts["chapterWindow"],
        "chapterWindow",
        (fields) => fields,
      );
      const yearToDate = readObject(
        counts["yearToDate"],
        "yearToDate",
        (fields) => fields,
      );
      expect(readNumber(chapterWindow["total"], "chapterWindow.total")).toBe(1);
      expect(readNumber(yearToDate["total"], "yearToDate.total")).toBe(1);
      expect(data["comingUp"]).toEqual([
        {
          id: "L1",
          date: seeded.rowDate,
          kind: "booking",
          eventDate: "2026-06-01",
          what: "Booked ordinary lunch.",
        },
      ]);
      expect(data["uncited"]).toEqual([
        {
          localDay: "2026-05-04",
          source: "chat",
          channel: "direct",
          kind: "interaction",
          locator: "chat:uncited-open-1",
        },
      ]);
      expect(data["loggedThrough"]).toEqual({
        kind: "row",
        id: "L2",
        date: seeded.rowDate,
        week: seeded.rowWeek,
      });

      const plainRun = spawnCliPlain(
        consumerCliPath,
        ["weekly-log", "plan", "--wiki", seeded.wiki, "--record", "person_ada"],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stdout + plainRun.stderr).not.toContain(highRowSentinel);
      expect(plainRun.stdout + plainRun.stderr).not.toContain(highRowFactName);
      expect(plainRun.stdout).toContain("Draft level: normal");
      expect(plainRun.stdout).toContain(
        `Withheld rows:\n- L2 (${seeded.rowDate}, plan)`,
      );
    },
    processTimeout,
  );

  test(
    "at noteLevel normal, chapter plan withholds L2, keeps log rows provenance count, and leaks zero sentinel in JSON and plain CLI output",
    async () => {
      const seeded = await seedWikiWithNormalAndHighRows();
      setAdaArchetype(seeded.wiki, "normal-layer");
      const env = realEnv(seeded.stateHome);

      const jsonRun = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--json",
        ],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(jsonRun.exitCode, `${jsonRun.stderr}${jsonRun.stdout}`).toBe(0);
      expect(jsonRun.stdout + jsonRun.stderr).not.toContain(highRowSentinel);
      expect(jsonRun.stdout + jsonRun.stderr).not.toContain(highRowFactName);
      const data = readEnvelopeData(jsonRun.stdout);
      expect(readString(data["draftLevel"], "draftLevel")).toBe("normal");
      expect(data["withheldRows"]).toEqual([
        { id: "L2", date: seeded.rowDate, kind: "plan" },
      ]);
      expect(data["uncitedFactRows"]).toEqual([]);
      expect(readString(data["provenanceStem"], "provenanceStem")).toContain(
        "log rows 2 through L2",
      );

      const plainRun = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", seeded.wiki, "--record", "person_ada"],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stdout + plainRun.stderr).not.toContain(highRowSentinel);
      expect(plainRun.stdout + plainRun.stderr).not.toContain(highRowFactName);
      expect(plainRun.stdout).toContain("Draft level: normal");
      expect(plainRun.stdout).toContain(
        `Withheld rows:\n- L2 (${seeded.rowDate}, plan)`,
      );
    },
    processTimeout,
  );

  test(
    "withheld high correction row L2 withdraws normal fact-new row L1 without leaking L2 text or emitting fact-row-uncited",
    async () => {
      const seeded = await seedWikiWithNormalAndHighRows({
        chapterDue: true,
        l1: {
          kind: "fact-new",
          what: "Started cycling to work.",
          event: "-",
        },
        l2: {
          kind: "correction",
          what: `Withdrawn private detail ${highRowSentinel}.`,
          event: "-",
          refs: "L1",
        },
      });
      setAdaArchetype(seeded.wiki, "normal-layer");
      const env = realEnv(seeded.stateHome);

      const jsonRun = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--json",
        ],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(jsonRun.exitCode, `${jsonRun.stderr}${jsonRun.stdout}`).toBe(0);
      expect(jsonRun.stdout + jsonRun.stderr).not.toContain(highRowSentinel);
      const data = readEnvelopeData(jsonRun.stdout);
      expect(data["uncitedFactRows"]).toEqual([]);
      expect(data["withheldRows"]).toEqual([
        { id: "L2", date: seeded.rowDate, kind: "correction" },
      ]);

      const summaryStem = readString(data["summaryStem"], "summaryStem");
      const provenanceStem = readString(
        data["provenanceStem"],
        "provenanceStem",
      );
      const draftPath = join(testFolder("withheld-correction-"), "draft.md");
      writeFileSync(
        draftPath,
        `${[
          "---",
          "summary: Ada kept a steady rhythm through April with ordinary plans.",
          "---",
          "",
          "## Relationship",
          "",
          "### 2026-04 April · Steady spring rhythm",
          "",
          `${summaryStem} · approved by Ada`,
          "",
          "- Observed: We checked in during April.",
          "",
          `provenance: ${provenanceStem}; claim evidence 1: chat:normal-1; approved 2026-05-15 by Ada`,
          "",
          "### 2026-03 March · Late winter",
          "",
          "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
          "",
          "- Observed: We checked in once during March.",
        ].join("\n")}\n`,
        "utf8",
      );

      const draftRun = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
          "--json",
        ],
        { extraEnv: env, timeoutMilliseconds: processTimeout },
      );
      expect(draftRun.exitCode, `${draftRun.stderr}${draftRun.stdout}`).toBe(0);
      expect(draftRun.stdout + draftRun.stderr).not.toContain(highRowSentinel);
      const draftData = readEnvelopeData(draftRun.stdout);
      const draftObj = readObject(
        draftData["draft"],
        "draft",
        (fields) => fields,
      );
      const findings = draftObj["findings"];
      expect(Array.isArray(findings)).toBe(true);
      if (Array.isArray(findings)) {
        const uncitedFindings = findings
          .map((entry, index) =>
            readObject(entry, `findings[${String(index)}]`, (fields) => ({
              kind: readString(fields["kind"], "kind"),
            })),
          )
          .filter((finding) => finding.kind === "fact-row-uncited");
        expect(uncitedFindings).toEqual([]);
      }
    },
    processTimeout,
  );
});
