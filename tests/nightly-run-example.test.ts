import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nightlyDraftRows } from "./fixtures/nightly-run-fixture.ts";
import { appendToBrief } from "./support/brief-refresh.ts";
import {
  root,
  runFixtureCliProcess,
  testTimeoutForCommands,
} from "./support/fixture-process.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import {
  calendarBatchFile,
  calendarItems,
  chatBatchFile,
  logTextOf,
  nightlyBatchFiles,
  nightlyChildrenPerRun,
  nightlyRunFixture,
  notePathOf,
  runNightlyFixture,
  stepsOf,
  storeRowsOf,
  wikiBytesOf,
} from "./support/nightly-run.ts";
import type { NightlyRunFixture } from "./support/nightly-run.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";
import { namedThingsIn } from "./support/nightly-run.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  buildDraftWithFrontMatter,
  draftAuditClock,
  setupCleanFirstChapterWiki,
  standingFactsBlock,
} from "./support/chapter-apply.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";

const generatedBlockPattern =
  /^<!-- BEGIN:agent-wiki-core-block (.*) -->$[\s\S]*?^<!-- END:agent-wiki-core-block \1 -->$/gmu;

function insertedOutsideGeneratedBlocks(before: string, after: string): string {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (
    end < before.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  if (start + end < before.length) {
    return `an existing byte changed at ${String(start)}:\n${after}`;
  }
  while (start > 0 && after[start - 1] === after[after.length - end - 1]) {
    start -= 1;
    end += 1;
  }
  return after
    .slice(start, after.length - end)
    .replaceAll(generatedBlockPattern, "")
    .trim();
}

async function consumerData(
  fixture: NightlyRunFixture,
  argv: readonly string[],
): Promise<Readonly<Record<string, unknown>>> {
  const run = await runFixtureCliProcess({
    script: "consumer-cli.ts",
    argv: [...argv, "--json"],
    env: fixture.environment,
  });
  expect(
    run.kind === "exited" ? run.exitCode : run.kind,
    `${run.stderr}${run.stdout}`,
  ).toBe(0);
  const result = readObject(
    parseJsonRecord(run.stdout, "stdout")["result"],
    "result",
    (fields) => fields,
  );
  return readObject(result["data"], "result.data", (fields) => fields);
}

async function agentRun(mode: "chapter-apply" | "chapter-apply-attended") {
  const chapter = await setupCleanFirstChapterWiki({
    includeStandingFacts: true,
  });
  const fixture: NightlyRunFixture = {
    wiki: chapter.wiki,
    stateHome: chapter.stateHome,
    folder: testFolder("nightly-run-agent-"),
    environment: {
      XDG_STATE_HOME: chapter.stateHome,
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      FIXTURE_WIKI_CLOCK: draftAuditClock,
      FIXTURE_WIKI_INGESTION_CLOCK: draftAuditClock,
      FIXTURE_WIKI_FAMILY_CLOCK: draftAuditClock,
      FIXTURE_WIKI_TIME_ZONE: "Europe/Lisbon",
    },
  };
  const batchFile = chatBatchFile(fixture.folder, ["person_ada"]);
  await pushBatchInProcess(
    chapter.cli,
    chapter.wiki,
    JSON.parse(readFileSync(batchFile, "utf8")),
  );
  const stems = await readPlanStems(chapter.cli, chapter.wiki);
  const chapterDraft = writeDraftFile(
    buildDraftWithFrontMatter(chapter.draftSummary, [
      standingFactsBlock(),
      buildChapterBlock({
        heading: `${stems.chapterKey} November · Seedlings planted`,
        summaryLine: `${stems.summaryStem} · approved by Ada`,
        claims: ["- Observed: We met at the garden gate."],
        provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:ada-1; approved ${chapter.closingDay} by Ada`,
      }),
    ]),
  );
  const agentAnswer = join(fixture.folder, "agent.json");
  const notesBefore = wikiBytesOf(fixture.wiki);
  const result = await runNightlyFixture(fixture, {
    batchFiles: [batchFile],
    argv: [
      "--draft",
      mode,
      "--chapter-draft",
      chapterDraft,
      "--agent-answer",
      agentAnswer,
    ],
  });
  const agent = readObject(
    JSON.parse(readFileSync(agentAnswer, "utf8")),
    "agent",
    (fields) => fields,
  );
  return {
    result,
    agent: { ...agent, stdout: String(agent["stdout"]) },
    notesBefore,
    notesAfter: wikiBytesOf(fixture.wiki),
  };
}

function logRowsOf(wiki: string): readonly (readonly string[])[] {
  return logTextOf(wiki)
    .split("\n")
    .filter((line) => line.startsWith("L"))
    .map((line) => line.split("\t"));
}

describe("the nightly order example on the fixture consumer", () => {
  test(
    "one run stores both batches, appends the clean rows citing items pushed in the same run, leaves the owner-kind row to the owner, rebuilds the briefs, passes family check and note check, adds only generated blocks to the notes and exits 0",
    async () => {
      const fixture = nightlyRunFixture();
      expect(storeRowsOf(fixture.stateHome).revisions).toEqual([]);
      const notesBefore = ["ada-mercer", "grace-hopper"].map((name) =>
        readFileSync(notePathOf(fixture.wiki, name), "utf8"),
      );
      const result = await runNightlyFixture(fixture, {
        batchFiles: nightlyBatchFiles(fixture.folder),
      });
      expect(
        result.run.kind === "exited" ? result.run.exitCode : result.run.kind,
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(0);
      expect(
        storeRowsOf(fixture.stateHome).revisions.map((row) => row.locator),
      ).toEqual([
        "calendar:cal-ada",
        "calendar:cal-grace",
        "chat:ada-1",
        "chat:grace-1",
      ]);
      const rows = logRowsOf(fixture.wiki);
      expect(rows.map((row) => [row[0], row[3], row[4], row[7]])).toEqual(
        (nightlyDraftRows["person_ada"] ?? []).map((row) => [
          row.id,
          "person_ada",
          row.kind,
          "chat:ada-1",
        ]),
      );
      expect(rows.map((row) => row[11])).not.toContain("-");
      expect(stepsOf(result)).toContainEqual({
        step: "append",
        subject: "person_grace",
        outcome: { kind: "needs-owner", causeCode: "SUCCESS_UNCHANGED" },
      });
      expect(
        stepsOf(result).filter((step) =>
          String(step.outcome.causeCode).startsWith("USAGE_"),
        ),
      ).toEqual([]);
      const notesAfter = ["ada-mercer", "grace-hopper"].map((name) =>
        readFileSync(notePathOf(fixture.wiki, name), "utf8"),
      );
      for (const note of notesAfter) {
        expect(note).toContain(
          "<!-- BEGIN:agent-wiki-core-block The story so far -->",
        );
      }
      expect(
        notesBefore.map((before, index) =>
          insertedOutsideGeneratedBlocks(before, notesAfter[index] ?? ""),
        ),
      ).toEqual(["## Relationship", "## Relationship"]);
      const familyCheck = await consumerData(fixture, [
        "family",
        "check",
        "--wiki",
        fixture.wiki,
      ]);
      expect(familyCheck["findings"]).toEqual([]);
      const noteCheck = await consumerData(fixture, [
        "note",
        "check",
        "--wiki",
        fixture.wiki,
      ]);
      expect(noteCheck["findings"]).toEqual([]);
      expect(result.lines[0]).toStartWith("Problems: none.");
    },
    testTimeoutForCommands(nightlyChildrenPerRun + 2),
  );

  test(
    "a drafting agent that runs chapter apply --draft with the environment it is given is refused on DOMAIN_OWNER_REQUIRED and no byte changes; with WIKI_UNATTENDED blanked it writes the chapter on a twin fixture",
    async () => {
      const refused = await agentRun("chapter-apply");
      expect(refused.agent, refused.agent.stdout).toMatchObject({
        kind: "exited",
        exitCode: 3,
      });
      expect(
        parseJsonRecord(refused.agent.stdout, "agent stdout")["result"],
      ).toMatchObject({
        causeCode: "DOMAIN_OWNER_REQUIRED",
      });
      expect(refused.notesAfter).toEqual(refused.notesBefore);
      const blanked = await agentRun("chapter-apply-attended");
      expect(blanked.agent, blanked.agent.stdout).toMatchObject({
        kind: "exited",
        exitCode: 0,
      });
      expect(blanked.notesAfter).not.toEqual(blanked.notesBefore);
    },
    testTimeoutForCommands(2 * nightlyChildrenPerRun),
  );

  test(
    "a consumer that drops WIKI_UNATTENDED fails the self-test: the only line says unattended mode did not reach the CLI, exit 1, and no store, log, note or folder byte changes; the normal consumer passes it and exits 0",
    async () => {
      const dropped = nightlyRunFixture();
      const before = bytesOfFolders([dropped.wiki, dropped.stateHome]);
      const result = await runNightlyFixture(dropped, {
        batchFiles: nightlyBatchFiles(dropped.folder),
        environment: { ...dropped.environment, FIXTURE_DROP_UNATTENDED: "1" },
      });
      expect(
        result.run.kind === "exited" ? result.run.exitCode : result.run.kind,
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.run.stdout).toBe(
        "No morning line: unattended mode did not reach the CLI.\n",
      );
      expect(bytesOfFolders([dropped.wiki, dropped.stateHome])).toEqual(before);
      const kept = nightlyRunFixture();
      const passed = await runNightlyFixture(kept, {
        batchFiles: nightlyBatchFiles(kept.folder),
      });
      expect(
        passed.run.kind === "exited" ? passed.run.exitCode : passed.run.kind,
        `${passed.run.stderr}${passed.run.stdout}`,
      ).toBe(0);
    },
    testTimeoutForCommands(2 * nightlyChildrenPerRun),
  );

  test(
    "a CLI that answers the self-test with success, even carrying DOMAIN_OWNER_REQUIRED, fails the self-test: the only line says unattended mode did not reach the CLI, exit 1, and no store, log or note byte changes",
    async () => {
      const fixture = nightlyRunFixture();
      const before = bytesOfFolders([fixture.wiki, fixture.stateHome]);
      const result = await runNightlyFixture(fixture, {
        batchFiles: nightlyBatchFiles(fixture.folder),
        argv: ["--cli", "success-self-test"],
      });
      expect(
        result.run.kind === "exited" ? result.run.exitCode : result.run.kind,
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.run.stdout).toBe(
        "No morning line: unattended mode did not reach the CLI.\n",
      );
      expect(bytesOfFolders([fixture.wiki, fixture.stateHome])).toEqual(before);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );

  test(
    "a hand-edited brief is left as it is at night: exit 0, its note bytes unchanged, no reflection stored, no owner-note row, the other brief rebuilt, and the morning line opens with the hand edit naming brief refresh --rescue; attended rescue then takes it",
    async () => {
      const fixture = nightlyRunFixture();
      const calendar = calendarBatchFile(
        fixture.folder,
        "calendar.json",
        calendarItems,
      );
      await consumerData(fixture, [
        "ingestion-batch",
        "push",
        "--wiki",
        fixture.wiki,
        "--batch",
        calendar,
      ]);
      await consumerData(fixture, [
        "brief",
        "refresh",
        "--wiki",
        fixture.wiki,
        "--all",
      ]);
      const adaPath = notePathOf(fixture.wiki, "ada-mercer");
      const gracePath = notePathOf(fixture.wiki, "grace-hopper");
      appendToBrief(adaPath, "> Picked up the spare key on Tuesday.");
      const adaBefore = readFileSync(adaPath);
      const graceBefore = readFileSync(gracePath);
      const result = await runNightlyFixture(fixture, {
        batchFiles: [
          chatBatchFile(fixture.folder),
          calendarBatchFile(fixture.folder, "calendar-later.json", [
            ...calendarItems,
            {
              id: "cal-grace-2",
              record: "person_grace",
              occurred: "2026-05-18T09:00:00Z",
            },
          ]),
        ],
      });
      expect(
        result.run.kind === "exited" ? result.run.exitCode : result.run.kind,
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(0);
      expect(readFileSync(adaPath)).toEqual(adaBefore);
      expect(readFileSync(gracePath)).not.toEqual(graceBefore);
      expect(
        storeRowsOf(fixture.stateHome).revisions.filter(
          (row) => row.source === "reflection",
        ),
      ).toEqual([]);
      expect(logRowsOf(fixture.wiki).map((row) => row[4])).not.toContain(
        "owner-note",
      );
      expect(result.lines[0]).toStartWith(
        "Problems: Ada Mercer: a generated block was edited by hand. Run brief refresh --rescue with the owner present",
      );
      const rescued = await consumerData(fixture, [
        "brief",
        "refresh",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--rescue",
      ]);
      expect(rescued["records"]).toMatchObject([
        { status: "rescued", record: "person_ada" },
      ]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun + 3),
  );

  test("the example and its README name no product, machine or person, and the README states each rule a consumer must keep", () => {
    const readme = readFileSync(
      join(root, "examples/nightly-run/README.md"),
      "utf8",
    );
    const texts = [
      readme,
      ...[
        "nightly-run.ts",
        "nightly-order.ts",
        "step-answer.ts",
        "process-group.ts",
      ].map((name) =>
        readFileSync(join(root, "examples/nightly-run", name), "utf8"),
      ),
    ];
    expect(texts.flatMap(namedThingsIn)).toEqual([]);
    const missing = [
      "after local midnight",
      "WIKI_UNATTENDED=1",
      "clear the variable",
      "self-test",
      "brief refresh --rescue",
      "nightly writer",
      "XDG_STATE_HOME",
      "--no-env-file",
      "128 + signal",
      "no morning line arrives",
    ].filter((phrase) => !readme.includes(phrase));
    expect(missing).toEqual([]);
  });
});
