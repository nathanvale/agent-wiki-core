import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runChapterPlanInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  draftAuditClock,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { fixedTestDay } from "./support/seal-check.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index),
);
const secretHex = Buffer.from(fixedSecret).toString("hex");
const secretBase64 = Buffer.from(fixedSecret).toString("base64");
const handleSpellings = [
  "+61 491 570 156",
  "+61491570156",
  "0491 570 156",
  "0491570156",
];
const noLeakValues = [...handleSpellings, secretHex, secretBase64];

const derivedKey = partyKey({
  kind: "phone",
  handle: handleSpellings[0] ?? "",
  defaultCallingCode: "+61",
  secret: fixedSecret,
});
if (!derivedKey.ok) {
  throw new Error("Expected valid fictional party key.");
}
const partyA = derivedKey.key;

const fixedPushClock = () => new Date(`${fixedTestDay}T10:00:00Z`);
const fixedPlanClock = () => new Date(`${fixedTestDay}T12:00:00Z`);

describe("spec H check 4: chapter plan coverage union for linked party keys stays separate from push reply", () => {
  test("chapter plan reports coverage from linked party key claims and reverts to record claims when row is removed", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const partyBatch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-10-01T00:00:00+01:00",
        through: "2026-01-01T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "cov-party-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:cov-party-1",
          occurred: "2025-11-10T10:00:00Z",
          channel: "direct",
        },
      ],
    };

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, partyBatch),
      { ingestionClock: fixedPushClock },
    );
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

    const peopleListPath = join(wiki, "people-list.json");
    writeFileSync(
      peopleListPath,
      JSON.stringify({
        version: 1,
        rows: [{ party: partyA, record: "person_ada_example" }],
      }),
    );

    const planCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        clock: fixedPlanClock,
      },
    });
    const withRow = await runChapterPlanInProcess(
      planCli,
      wiki,
      "person_ada_example",
    );
    expect(withRow).toMatchObject({
      coverageGaps: [
        {
          source: "mail",
          firstLocalDate: "2025-10-01",
          lastLocalDate: "2025-12-31",
        },
      ],
    });
    expectNoLeak(JSON.stringify(withRow), noLeakValues, {
      context: "check 4 chapter plan with row",
    });

    rmSync(peopleListPath);
    const withoutRow = await runChapterPlanInProcess(
      planCli,
      wiki,
      "person_ada_example",
    );
    expect(withoutRow).toMatchObject({
      coverageGaps: [
        {
          source: "chat",
          firstLocalDate: "2025-10-01",
          lastLocalDate: "2025-12-31",
        },
        {
          source: "mail",
          firstLocalDate: "2025-10-01",
          lastLocalDate: "2025-12-31",
        },
      ],
    });
  });

  test("push reply records and parties coverage stay apart even when people-list.json links the key to the record", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    writeFileSync(
      join(wiki, "people-list.json"),
      JSON.stringify({
        version: 1,
        rows: [{ party: partyA, record: "person_ada_example" }],
      }),
    );

    const partyOnlyLater = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-11-01T00:00:00Z",
        through: "2025-12-15T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [],
    };
    const r1 = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, partyOnlyLater),
      { ingestionClock: fixedPushClock },
    );
    expect(r1.kind === "envelope" && r1.exitCode === 0).toBe(true);

    const recordEarlier = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-10-01T00:00:00Z",
        through: "2025-10-15T00:00:00Z",
      },
      records: ["person_ada_example"],
      parties: [partyA],
      items: [],
    };
    const r2 = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, recordEarlier),
      { ingestionClock: fixedPushClock },
    );
    expect(r2.kind).toBe("envelope");
    if (r2.kind !== "envelope") return;
    expect(r2.exitCode, r2.envelope.message).toBe(0);
    expect(r2.envelope.result.data).toMatchObject({
      records: [
        {
          record: "person_ada_example",
          coveredTo: "2025-10-15T00:00:00Z",
          coverageGaps: [],
        },
      ],
      parties: [
        {
          party: partyA,
          coveredTo: "2025-12-15T00:00:00Z",
          coverageGaps: [
            {
              from: "2025-10-15T00:00:00Z",
              through: "2025-11-01T00:00:00Z",
            },
          ],
        },
      ],
    });
  });
});

describe("spec H check 6: fixing a wrong match moves items and coverage with no store write, survives re-send and triggers provenance-differs", () => {
  test("re-pointing one people list row moves items from X to Y, leaves store bytes unchanged, survives batch re-sends, and makes Y draft report provenance-differs", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    writeFileSync(
      join(fixture.wiki, "wiki", "people", "grace-example.md"),
      personNote("person_grace", "Grace Example"),
    );

    const peopleListPath = join(fixture.wiki, "people-list.json");
    writeFileSync(
      peopleListPath,
      JSON.stringify({
        version: 1,
        rows: [{ party: partyA, record: "person_grace" }],
      }),
    );

    const batchOne = {
      version: 1,
      source: "mail",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-04-16T00:00:00+01:00",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "fix-match-1",
          kind: "interaction",
          party: partyA,
          channel: "inbox",
          locator: "mail:fix-match-1",
          occurred: "2026-04-05T10:00:00+01:00",
        },
      ],
    };
    const batchTwo = {
      version: 1,
      source: "mail",
      window: {
        from: "2026-04-16T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "fix-match-2",
          kind: "interaction",
          party: partyA,
          channel: "inbox",
          locator: "mail:fix-match-2",
          occurred: "2026-04-20T10:00:00+01:00",
        },
      ],
    };

    const p1 = await runFixtureInProcess(
      fixture.stateHome,
      pushArguments(fixture.wiki, batchOne),
      { ingestionClock: () => new Date(draftAuditClock) },
    );
    expect(p1.kind === "envelope" && p1.exitCode === 0).toBe(true);
    const p2 = await runFixtureInProcess(
      fixture.stateHome,
      pushArguments(fixture.wiki, batchTwo),
      { ingestionClock: () => new Date(draftAuditClock) },
    );
    expect(p2.kind === "envelope" && p2.exitCode === 0).toBe(true);

    const stemsBeforeEdit = await readPlanStems(fixture.cli, fixture.wiki);
    const blockBeforeEdit = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${stemsBeforeEdit.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stemsBeforeEdit.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      buildDraftSection([
        blockBeforeEdit,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const auditBefore = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      draftPath,
    );
    expect(
      auditBefore.findings.some(
        (finding) => finding.kind === "provenance-differs",
      ),
    ).toBe(false);

    const storePath = storePathIn(fixture.stateHome);
    const storeBytesBefore = readFileSync(storePath);

    writeFileSync(
      peopleListPath,
      JSON.stringify({
        version: 1,
        rows: [{ party: partyA, record: "person_ada" }],
      }),
    );

    const planXAfter = await runChapterPlanInProcess(
      fixture.cli,
      fixture.wiki,
      "person_grace",
    );
    expect(planXAfter).toMatchObject({ items: [] });

    const planYAfter = await runChapterPlanInProcess(
      fixture.cli,
      fixture.wiki,
      "person_ada",
    );
    expect(planYAfter).toMatchObject({
      coverageGaps: [],
      items: [
        { locator: "mail:fix-match-1" },
        { locator: "chat:1" },
        { locator: "chat:2" },
        { locator: "mail:fix-match-2" },
      ],
    });

    const storeBytesAfter = readFileSync(storePath);
    expect(Buffer.compare(storeBytesBefore, storeBytesAfter)).toBe(0);

    const resendOne = await runFixtureInProcess(
      fixture.stateHome,
      pushArguments(fixture.wiki, batchOne),
      { ingestionClock: () => new Date(draftAuditClock) },
    );
    expect(resendOne.kind === "envelope" && resendOne.exitCode === 0).toBe(
      true,
    );
    if (resendOne.kind === "envelope") {
      expect(resendOne.envelope.result.data).toMatchObject({
        added: 0,
        revised: 0,
        unchanged: 1,
      });
    }
    const resendTwo = await runFixtureInProcess(
      fixture.stateHome,
      pushArguments(fixture.wiki, batchTwo),
      { ingestionClock: () => new Date(draftAuditClock) },
    );
    expect(resendTwo.kind === "envelope" && resendTwo.exitCode === 0).toBe(
      true,
    );
    if (resendTwo.kind === "envelope") {
      expect(resendTwo.envelope.result.data).toMatchObject({
        added: 0,
        revised: 0,
        unchanged: 1,
      });
    }

    const planXAfterResend = await runChapterPlanInProcess(
      fixture.cli,
      fixture.wiki,
      "person_grace",
    );
    expect(planXAfterResend).toMatchObject({ items: [] });

    const auditAfter = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      draftPath,
    );
    expect(
      auditAfter.findings.some(
        (finding) => finding.kind === "provenance-differs",
      ),
    ).toBe(true);
  });
});

describe("spec H check 9: chapter plan coverage and draft audit outputs carry no handle or secret", () => {
  test("process stdout, stderr and JSON envelope of chapter plan and draft audit leak no handle or secret", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    writeFileSync(
      join(fixture.wiki, "people-list.json"),
      JSON.stringify({
        version: 1,
        rows: [{ party: partyA, record: "person_ada" }],
      }),
    );
    const batch = {
      version: 1,
      source: "mail",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "audit-noleak-1",
          kind: "interaction",
          party: partyA,
          channel: "inbox",
          locator: "mail:audit-noleak-1",
          occurred: "2026-04-08T10:00:00+01:00",
        },
      ],
    };
    const pushed = await runFixtureInProcess(
      fixture.stateHome,
      pushArguments(fixture.wiki, batch),
      { ingestionClock: () => new Date(draftAuditClock) },
    );
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

    const stemsBeforeEdit = await readPlanStems(fixture.cli, fixture.wiki);
    const blockBeforeEdit = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${stemsBeforeEdit.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${stemsBeforeEdit.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      buildDraftSection([
        blockBeforeEdit,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const env = {
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      FIXTURE_WIKI_CLOCK: draftAuditClock,
    };
    const planJson = runFixtureProcess(
      fixture.stateHome,
      [
        "chapter",
        "plan",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
        "--json",
      ],
      { extraEnv: env },
    );
    expect(planJson.exitCode, planJson.stderr).toBe(0);
    const planPlain = runFixtureProcess(
      fixture.stateHome,
      [
        "chapter",
        "plan",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ],
      { extraEnv: env },
    );
    expect(planPlain.exitCode, planPlain.stderr).toBe(0);

    for (const [label, output] of [
      ["plan --draft json stdout", planJson.stdout],
      ["plan --draft json stderr", planJson.stderr],
      ["plan --draft plain stdout", planPlain.stdout],
      ["plan --draft plain stderr", planPlain.stderr],
    ] as const) {
      expectNoLeak(output, noLeakValues, { context: label });
    }
  });
});
