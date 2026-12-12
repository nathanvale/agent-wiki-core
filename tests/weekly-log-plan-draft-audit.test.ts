import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { readObject } from "./support/json.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";

const fixedClock = "2026-05-15T12:00:00Z";

function mountedCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
}

function writeDraft(content: string | Uint8Array, name = "draft.tsv"): string {
  const dir = testFolder("weekly-log-draft-");
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

function writeLogFile(
  wiki: string,
  yearFile: string,
  rows: readonly string[],
): string {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, yearFile);
  writeFileSync(filePath, `${[weeklyLogHeader, ...rows].join("\n")}\n`, "utf8");
  return filePath;
}

async function seedWikiWithHeldLocator() {
  const seeded = await writeRecordedBlocks([
    recordedChapter({
      key: "2026-04 April",
      heading: "2026-04 April · Spring notes",
      summaryLine: "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Ada",
      window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
      approved: "2026-05-01 by Ada",
      appearance: "approved",
    }),
  ]);
  writeFileSync(
    join(seeded.wiki, "wiki/people/grace.md"),
    [
      "---",
      "family: person",
      "record_id: person_grace",
      "created: 2026-01-01",
      "summary: Grace note.",
      "---",
      "",
      "# Grace",
      "",
    ].join("\n"),
    "utf8",
  );
  const cli = mountedCli(seeded.stateHome);
  await pushBatchInProcess(cli, seeded.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-05-01T00:00:00Z",
      through: "2026-05-15T12:00:00Z",
    },
    records: ["person_ada"],
    items: [
      {
        id: "held-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:held-1",
        occurred: "2026-05-10T10:00:00Z",
        channel: "direct",
      },
    ],
  });
  return { ...seeded, cli };
}

async function runDraftAudit(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
) {
  const outcome = await cli.inProcess([
    "weekly-log",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from weekly-log plan --draft.");
  }
  return outcome;
}

describe("spec J ticket 2: weekly-log plan --draft row audit", () => {
  test("valid headerless draft with intra-draft refs and chapter-ref-only row awaits approval without writing weekly-log/", async () => {
    const { wiki, cli } = await seedWikiWithHeldLocator();
    const logPath = writeLogFile(wiki, "2026.tsv", [
      "L1\t2026-05-10\t2026-W19\tperson_ada\tinteraction\tCoffee catch-up.\t-\tchat:held-1\t-\t-\tnormal\t-",
    ]);
    const beforeBytes = readFileSync(logPath);
    const draftPath = writeDraft(
      [
        "L2\t2026-05-15\t2026-W20\tperson_ada\tplan\tPlanned June walk.\t2026-06-01\tchapter 2026-04\t-\t-\tnormal\t-",
        "L3\t2026-05-15\t2026-W20\tperson_ada\tcorrection\tClarified June walk date.\t2026-06-02\tchat:held-1\tL2\t-\tnormal\t-",
      ].join("\n") + "\n",
    );
    const outcome = await runDraftAudit(cli, wiki, draftPath);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    const data = readObject(outcome.envelope.result.data, "data", (r) => r);
    expect(data["draft"]).toEqual({
      status: "awaiting-approval",
      rowCount: 2,
      targetFile: "weekly-log/2026.tsv",
      findings: [],
    });
    expect(readFileSync(logPath).equals(beforeBytes)).toBe(true);
  });

  test("empty draft file and UTF-8 BOM draft file never return awaiting-approval", async () => {
    const { wiki, cli } = await seedWikiWithHeldLocator();
    const emptyDraft = writeDraft("", "empty.tsv");
    const emptyOutcome = await runDraftAudit(cli, wiki, emptyDraft);
    expect(emptyOutcome.exitCode, emptyOutcome.envelope.message).toBe(0);
    const emptyData = readObject(
      emptyOutcome.envelope.result.data,
      "emptyData",
      (r) => r,
    );
    const emptyDraftResult = readObject(
      emptyData["draft"],
      "emptyDraft",
      (r) => r,
    );
    expect(emptyDraftResult["status"]).toBe("findings");

    const bomBytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(
        "L1\t2026-05-15\t2026-W20\tperson_ada\tinteraction\tWalk.\t-\tchat:held-1\t-\t-\tnormal\t-\n",
        "utf8",
      ),
    ]);
    const bomDraft = writeDraft(bomBytes, "bom.tsv");
    const bomOutcome = await runDraftAudit(cli, wiki, bomDraft);
    expect(bomOutcome.exitCode, bomOutcome.envelope.message).not.toBe(0);
    expect(bomOutcome.envelope.message).toContain("UTF-8 BOM");
    expect(bomOutcome.envelope.message).toContain("Repair:");
  });

  test("each draft-audit fault tested alone exits 0 and names the draft line", async () => {
    const { wiki, cli } = await seedWikiWithHeldLocator();
    writeLogFile(wiki, "2026.tsv", [
      "L1\t2026-05-10\t2026-W19\tperson_ada\tinteraction\tCoffee catch-up.\t-\tchat:held-1\t-\t-\tnormal\t-",
    ]);

    const cases = [
      {
        expectedKind: "row-id-gap",
        line: "L4\t2026-05-15\t2026-W20\tperson_ada\tinteraction\tWalked home.\t-\tchat:held-1\t-\t-\tnormal\t-\n",
      },
      {
        expectedKind: "row-other-record",
        line: "L2\t2026-05-15\t2026-W20\tperson_grace\tinteraction\tWalked home.\t-\tchat:held-1\t-\t-\tnormal\t-\n",
      },
      {
        expectedKind: "row-date-future",
        line: "L2\t2026-05-16\t2026-W20\tperson_ada\tinteraction\tWalked home.\t-\tchat:held-1\t-\t-\tnormal\t-\n",
      },
      {
        expectedKind: "locator-not-held",
        line: "L2\t2026-05-15\t2026-W20\tperson_ada\tinteraction\tWalked home.\t-\tchat:not-in-store\t-\t-\tnormal\t-\n",
      },
    ] as const;

    for (const testCase of cases) {
      const outcome = await runDraftAudit(
        cli,
        wiki,
        writeDraft(testCase.line, `${testCase.expectedKind}.tsv`),
      );
      expect(outcome.exitCode, outcome.envelope.message).toBe(0);
      const data = readObject(outcome.envelope.result.data, "data", (r) => r);
      const draft = readObject(data["draft"], "draft", (r) => r);
      expect(draft["status"]).toBe("findings");
      expect(draft["findings"]).toEqual([
        expect.objectContaining({
          check: "draft-audit",
          kind: testCase.expectedKind,
          line: 1,
        }),
      ]);
    }
  });

  test("bad draft rows trigger Ticket 1 weekly-log findings naming the 1-based draft line without echoing contact values", async () => {
    const { wiki, cli } = await seedWikiWithHeldLocator();
    const secretPhone = "+61 491 570 999";
    const draftPath = writeDraft(
      [
        "L1\t2026-05-10\t2026-W19\tperson_ada\tinteraction\tShort row.\t-\tchat:held-1\t-\t-\tnormal",
        "L2\t2026-05-10\t2026-W20\tperson_ada\tunknown-kind\tWalk.\tbad-date\tchat:held-1\t-\t-\tstrict\t-",
        "L3\t2026-05-10\t2026-W19\tperson_ada\tcorrection\tMissing ref on correction.\t-\tchat:held-1\t-\t-\tnormal\t-",
        `L4\t2026-05-10\t2026-W19\tperson_ada\tinteraction\tSaid "four words quoted here" flaky ${secretPhone}.\t-\tchat:held-1\t-\t-\tnormal\t-`,
      ].join("\n"),
      "bad-rows.tsv",
    );
    const outcome = await runDraftAudit(cli, wiki, draftPath);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expectNoLeak(JSON.stringify(outcome.envelope), [secretPhone]);
    const data = readObject(outcome.envelope.result.data, "data", (r) => r);
    const draft = readObject(data["draft"], "draft", (r) => r);
    const findings = Array.isArray(draft["findings"]) ? draft["findings"] : [];
    const byLineKind = findings.map((entry) => {
      const rec = readObject(entry, "finding", (r) => r);
      return `${String(rec["line"])}:${String(rec["check"])}:${String(rec["kind"])}`;
    });
    expect(byLineKind).toContain("1:weekly-log:log-row-shape");
    expect(byLineKind).toContain("2:weekly-log:log-row-week");
    expect(byLineKind).toContain("2:weekly-log:log-row-kind");
    expect(byLineKind).toContain("2:weekly-log:log-row-event-date");
    expect(byLineKind).toContain("2:weekly-log:log-row-level");
    expect(byLineKind).toContain("3:weekly-log:log-row-refs");
    expect(byLineKind).toContain("4:weekly-log:log-quote-run");
    expect(byLineKind).toContain("4:weekly-log:log-label-word");
    expect(byLineKind).toContain("4:weekly-log:log-contact-value");
    expect(byLineKind).toContain("4:weekly-log:log-file-shape");
  });

  test("corrupt existing weekly log refuses with Repair: and later existing year file reports finding on draft", async () => {
    const { wiki, cli } = await seedWikiWithHeldLocator();
    const dir = join(wiki, "weekly-log");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "2026.tsv"), "bad-header\n", "utf8");
    const refused = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    expect(refused.exitCode, refused.envelope.message).not.toBe(0);
    expect(refused.envelope.message).toContain("Repair:");

    writeFileSync(join(dir, "2026.tsv"), `${weeklyLogHeader}\n`, "utf8");
    writeLogFile(wiki, "2027.tsv", [
      "L1\t2027-01-05\t2027-W01\tperson_ada\tinteraction\tFuture file.\t-\tchat:held-1\t-\t-\tnormal\t-",
    ]);
    const draftPath = writeDraft(
      "L2\t2026-05-15\t2026-W20\tperson_ada\tinteraction\tToday row.\t-\tchat:held-1\t-\t-\tnormal\t-\n",
      "later-year.tsv",
    );
    const laterOutcome = await runDraftAudit(cli, wiki, draftPath);
    expect(laterOutcome.exitCode, laterOutcome.envelope.message).toBe(0);
    const data = readObject(
      laterOutcome.envelope.result.data,
      "data",
      (r) => r,
    );
    const draft = readObject(data["draft"], "draft", (r) => r);
    expect(draft["status"]).toBe("findings");
    expect(draft["findings"]).toEqual([
      expect.objectContaining({
        check: "weekly-log",
        kind: "log-file-shape",
        line: 1,
      }),
    ]);
  });
});
