import { describe, expect, test } from "bun:test";
import { isOwnerLogKind, isOwnerLogRow } from "agent-wiki-core/commands";
import { parseArchetypeKindName } from "../src/relationship/archetypes/table/text/rules.ts";
import { parseSuggestionKind } from "../src/relationship/weekly-log/kind-rules/rules.ts";
import {
  type LogKind,
  type LogRowId,
  type WeeklyLogRow,
  coreLogKindNames,
  parseLogKind,
} from "../src/relationship/weekly-log/rules.ts";
import {
  cliTimeout,
  consumerCliPath,
  fixedClock,
  makeRow,
  parseRowsForTest,
  runDraftAuditFindings,
  runFamilyCheckKinds,
  seedWiki,
  writeDraftFile,
} from "./support/capture-log-kinds.ts";
import { writeWeeklyLogRows } from "./support/pattern-claim-audit.ts";
import { spawnCliJson } from "./support/wiki.ts";

describe("Spec T ticket 1: capture log kinds, ownerKind mark, and row rules", () => {
  test(
    "valid next-time, done, care, and suggestion rows pass family check, weekly-log plan --draft, and real CLI weekly-log apply",
    async () => {
      const { wiki, stateHome, cli } = await seedWiki();
      const draftRows = [
        makeRow({ id: "L1", kind: "next-time", what: "Ask about garden." }),
        makeRow({ id: "L2", kind: "care", what: "Bring soup on Tuesday." }),
        makeRow({
          id: "L3",
          kind: "suggestion",
          what: "conflict: Discussed boundary around weekend visits.",
        }),
        makeRow({
          id: "L4",
          kind: "done",
          what: "Asked about garden.",
          refs: "L1",
        }),
      ];
      const draftAudit = await runDraftAuditFindings(cli, wiki, draftRows);
      expect(draftAudit.status).toBe("awaiting-approval");
      expect(draftAudit.findings).toEqual([]);

      const applyOutcome = spawnCliJson(
        consumerCliPath,
        [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          writeDraftFile(draftRows),
        ],
        {
          extraEnv: {
            XDG_STATE_HOME: stateHome,
            FIXTURE_WIKI_INGESTION: "on",
            FIXTURE_WIKI_RELATIONSHIP: "on",
            FIXTURE_WIKI_CLOCK: fixedClock,
            FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
          },
        },
      );
      expect(
        applyOutcome.exitCode,
        `${applyOutcome.stdout}\n${applyOutcome.stderr}`,
      ).toBe(0);
      expect(await runFamilyCheckKinds(cli, wiki)).toEqual([]);
    },
    cliTimeout,
  );

  test.each([
    { kind: "next-time", what: "Ask about toxic habit.", refs: "-" },
    { kind: "care", what: "Check in after toxic week.", refs: "-" },
    { kind: "suggestion", what: "care: Check in after toxic week.", refs: "-" },
    { kind: "done", what: "Closed toxic thread.", refs: "L1" },
  ])(
    "labelRule checked rejects banned label word on $kind",
    async ({ kind, what, refs }) => {
      const { wiki, cli } = await seedWiki();
      writeWeeklyLogRows(wiki, [
        makeRow({ id: "L1", kind: "next-time", what: "Ask about books." }),
        makeRow({ id: "L2", kind, what, refs }),
      ]);
      const findings = await runFamilyCheckKinds(cli, wiki);
      expect(findings.map((item) => item.kind)).toEqual(["log-label-word"]);
    },
  );

  test("isOwnerLogKind matches literal oracle across all 22 core kinds and archetype kinds", () => {
    const expectedOwnerKinds = new Set(
      "conflict repair care correction done pattern-confirmed pattern-dismissed".split(
        " ",
      ),
    );
    const expectedNonOwnerKinds =
      "fact-new fact-change plan commitment booking trip health life-event milestone interaction preference gift next-time suggestion owner-note".split(
        " ",
      );
    expect(coreLogKindNames.length).toBe(22);
    const mismatches: string[] = [];
    for (const rawKind of [...expectedOwnerKinds, ...expectedNonOwnerKinds]) {
      const coreKind = parseLogKind(rawKind);
      if (coreKind === null) {
        mismatches.push(`missing:${rawKind}`);
        continue;
      }
      const actual = isOwnerLogKind({ kind: "core", name: coreKind });
      if (actual !== expectedOwnerKinds.has(rawKind)) {
        mismatches.push(`${rawKind}:got=${String(actual)}`);
      }
    }
    const archetypeKind = parseArchetypeKindName("pet-clash");
    expect(archetypeKind).not.toBeNull();
    if (archetypeKind !== null) {
      const kind: LogKind = { kind: "archetype", name: archetypeKind };
      expect(isOwnerLogKind(kind)).toBe(false);
    }
    expect(mismatches).toEqual([]);
  });

  test("isOwnerLogRow marks owner kinds and accepted suggestions while leaving ordinary rows false", () => {
    expect(parseSuggestionKind("plan: Visit coast.")).toBe("plan");
    expect(parseSuggestionKind("No prefix")).toBeNull();
    const { rows, rowsById } = parseRowsForTest([
      makeRow({ id: "L1", kind: "suggestion", what: "plan: Visit coast." }),
      makeRow({ id: "L2", kind: "plan", what: "Visit coast.", refs: "L1" }),
      makeRow({
        id: "L3",
        kind: "interaction",
        what: "Mentioned.",
        refs: "L1",
      }),
      makeRow({ id: "L4", kind: "plan", what: "Plain plan without ref." }),
      makeRow({ id: "L5", kind: "next-time", what: "Ask about trains." }),
      makeRow({ id: "L6", kind: "care", what: "Bring tea on Friday." }),
    ]);
    expect(
      rows.map((row) => ({
        id: String(row.id),
        owner: isOwnerLogRow({ row, rowsById }),
      })),
    ).toEqual([
      { id: "L1", owner: false },
      { id: "L2", owner: true },
      { id: "L3", owner: false },
      { id: "L4", owner: false },
      { id: "L5", owner: false },
      { id: "L6", owner: true },
    ]);
  });

  test("isOwnerLogRow ignores cross-record suggestion targets in a two-record rowsById map", () => {
    const adaParsed = parseRowsForTest([
      makeRow({
        id: "L1",
        record: "person_ada",
        kind: "suggestion",
        what: "plan: Visit coast.",
      }),
    ]);
    const graceParsed = parseRowsForTest([
      makeRow({
        id: "L1",
        record: "person_grace",
        kind: "interaction",
        what: "Earlier note.",
      }),
      makeRow({
        id: "L2",
        record: "person_grace",
        kind: "plan",
        what: "Visit coast.",
        refs: "L1",
      }),
    ]);
    const adaSuggestion = adaParsed.rows[0];
    const gracePlan = graceParsed.rows[1];
    expect(adaSuggestion).toBeDefined();
    expect(gracePlan).toBeDefined();
    if (adaSuggestion !== undefined && gracePlan !== undefined) {
      const twoRecordMap = new Map<LogRowId, WeeklyLogRow>([
        [adaSuggestion.id, adaSuggestion],
        [gracePlan.id, gracePlan],
      ]);
      expect(isOwnerLogRow({ row: gracePlan, rowsById: twoRecordMap })).toBe(
        false,
      );
    }
  });

  test("next-time-dated emits once with line in family check and weekly-log plan --draft; event '-' passes", async () => {
    const { wiki, cli } = await seedWiki();
    const datedRow = makeRow({
      id: "L1",
      kind: "next-time",
      what: "Ask about roof repair.",
      event: "2026-06-15",
    });
    const cleanRow = makeRow({
      id: "L1",
      kind: "next-time",
      what: "Ask about roof repair.",
      event: "-",
    });
    const draftBad = await runDraftAuditFindings(cli, wiki, [datedRow]);
    expect(draftBad.status).toBe("findings");
    expect(draftBad.findings.map((i) => i.kind)).toEqual(["next-time-dated"]);
    expect(draftBad.findings[0]?.detail).toContain(
      'Repair: set the event cell to "-"',
    );
    const draftGood = await runDraftAuditFindings(cli, wiki, [cleanRow]);
    expect(draftGood.status).toBe("awaiting-approval");
    expect(draftGood.findings).toEqual([]);
    writeWeeklyLogRows(wiki, [datedRow]);
    const checkBad = await runFamilyCheckKinds(cli, wiki);
    expect(checkBad.map((i) => i.kind)).toEqual(["next-time-dated"]);
    expect(checkBad[0]?.line).toBe(2);
    writeWeeklyLogRows(wiki, [cleanRow]);
    expect(await runFamilyCheckKinds(cli, wiki)).toEqual([]);
  });

  test.each([
    { label: "empty refs", what: "Empty ref.", refs: "-" },
    { label: "non-openable stored trip target", what: "Trip ref.", refs: "L1" },
    { label: "cross-record target", what: "Grace ref.", refs: "L2" },
  ])(
    "done-refs fires unmasked for $label in family check and weekly-log plan --draft",
    async ({ what, refs }) => {
      const { wiki, cli } = await seedWiki();
      const storedTrip = makeRow({
        id: "L1",
        kind: "trip",
        what: "Porto trip.",
      });
      const graceNextTime = makeRow({
        id: "L2",
        record: "person_grace",
        kind: "next-time",
        what: "Ask Grace about seeds.",
      });
      writeWeeklyLogRows(wiki, [storedTrip, graceNextTime]);
      const badRow = makeRow({ id: "L3", kind: "done", what, refs });
      const draftRes = await runDraftAuditFindings(cli, wiki, [badRow]);
      writeWeeklyLogRows(wiki, [storedTrip, graceNextTime, badRow]);
      const checkRes = await runFamilyCheckKinds(cli, wiki);
      expect(draftRes.findings.map((item) => item.kind)).toEqual(["done-refs"]);
      expect(checkRes.map((item) => item.kind)).toEqual(["done-refs"]);
    },
  );

  test("done-refs fires once in weekly-log plan --draft when done names a draft trip row", async () => {
    const { wiki, cli } = await seedWiki();
    const storedTrip = makeRow({ id: "L1", kind: "trip", what: "Porto trip." });
    const graceNextTime = makeRow({
      id: "L2",
      record: "person_grace",
      kind: "next-time",
      what: "Ask Grace about seeds.",
    });
    writeWeeklyLogRows(wiki, [storedTrip, graceNextTime]);
    const draftRows = [
      makeRow({ id: "L3", kind: "trip", what: "Lisbon weekend trip." }),
      makeRow({
        id: "L4",
        kind: "done",
        what: "Closed draft trip.",
        refs: "L3",
      }),
    ];
    const draftRes = await runDraftAuditFindings(cli, wiki, draftRows);
    expect(draftRes.status).toBe("findings");
    expect(draftRes.findings.map((item) => item.kind)).toEqual(["done-refs"]);
  });

  test("draft done closes stored openable kinds and allows idempotent second done", async () => {
    const { wiki, cli } = await seedWiki();
    const storedOpenRows = [
      makeRow({ id: "L1", kind: "next-time", what: "Ask about garden." }),
      makeRow({ id: "L2", kind: "commitment", what: "Send recipe." }),
      makeRow({ id: "L3", kind: "plan", what: "Walk by the river." }),
      makeRow({ id: "L4", kind: "booking", what: "Dinner table booked." }),
      makeRow({ id: "L5", kind: "care", what: "Check in after flight." }),
    ];
    writeWeeklyLogRows(wiki, storedOpenRows);
    const draftDoneRows = [
      makeRow({
        id: "L6",
        kind: "done",
        what: "Completed all five open rows.",
        refs: "L1, L2, L3, L4, L5",
      }),
      makeRow({
        id: "L7",
        kind: "done",
        what: "Confirmed L1 closed again.",
        refs: "L1",
      }),
    ];
    const draftAudit = await runDraftAuditFindings(cli, wiki, draftDoneRows);
    expect(draftAudit.status).toBe("awaiting-approval");
    expect(draftAudit.findings).toEqual([]);
    writeWeeklyLogRows(wiki, [...storedOpenRows, ...draftDoneRows]);
    expect(await runFamilyCheckKinds(cli, wiki)).toEqual([]);
  });

  test.each([
    { label: "missing prefix", what: "No proposed kind prefix here." },
    { label: "unknown kind", what: "mystery: Not a real kind." },
    { label: "suggestion", what: "suggestion: Nested suggestion." },
    { label: "done", what: "done: Cannot suggest done." },
    { label: "correction", what: "correction: Cannot suggest correction." },
    { label: "pattern-confirmed", what: "pattern-confirmed: Disallowed." },
    { label: "pattern-dismissed", what: "pattern-dismissed: Disallowed." },
    { label: "inactive archetype kind", what: "pet-clash: Inactive on Ada." },
  ])(
    "suggestion-kind fires once for $label in family check and weekly-log plan --draft",
    async ({ what }) => {
      const { wiki, cli } = await seedWiki({ adaArchetypes: ["neighbour"] });
      const badRow = makeRow({ id: "L1", kind: "suggestion", what });
      const draftAudit = await runDraftAuditFindings(cli, wiki, [badRow]);
      expect(draftAudit.findings.map((i) => i.kind)).toEqual([
        "suggestion-kind",
      ]);
      writeWeeklyLogRows(wiki, [badRow]);
      const checkFindings = await runFamilyCheckKinds(cli, wiki);
      expect(checkFindings.map((i) => i.kind)).toEqual(["suggestion-kind"]);
    },
  );

  test("suggestion-kind redacts contact values in proposed kind detail", async () => {
    const { wiki, cli } = await seedWiki();
    const badRow = makeRow({
      id: "L1",
      kind: "suggestion",
      what: "alice@example.com: Ask about garden.",
    });
    const draftAudit = await runDraftAuditFindings(cli, wiki, [badRow]);
    const draftFinding = draftAudit.findings.find(
      (item) => item.kind === "suggestion-kind",
    );
    expect(draftFinding).toBeDefined();
    expect(draftFinding?.detail).not.toContain("alice@example.com");
    expect(draftFinding?.detail).toContain("[redacted-email]");

    writeWeeklyLogRows(wiki, [badRow]);
    const checkFindings = await runFamilyCheckKinds(cli, wiki);
    const checkFinding = checkFindings.find(
      (item) => item.kind === "suggestion-kind",
    );
    expect(checkFinding).toBeDefined();
    expect(checkFinding?.detail).not.toContain("alice@example.com");
    expect(checkFinding?.detail).toContain("[redacted-email]");
  });

  test("suggestion-kind passes for core kinds and active archetype kind", async () => {
    const { wiki, cli } = await seedWiki({ adaArchetypes: ["pet-owner"] });
    const goodRows = [
      makeRow({ id: "L1", kind: "suggestion", what: "conflict: Missed time." }),
      makeRow({ id: "L2", kind: "suggestion", what: "care: Check in soon." }),
      makeRow({ id: "L3", kind: "suggestion", what: "pet-clash: Leash rule." }),
    ];
    const draftAudit = await runDraftAuditFindings(cli, wiki, goodRows);
    expect(draftAudit.status).toBe("awaiting-approval");
    expect(draftAudit.findings).toEqual([]);
    writeWeeklyLogRows(wiki, goodRows);
    expect(await runFamilyCheckKinds(cli, wiki)).toEqual([]);
  });

  test("missing record skips suggestion-kind while keeping next-time-dated", async () => {
    const { wiki, cli } = await seedWiki();
    writeWeeklyLogRows(wiki, [
      makeRow({
        id: "L1",
        record: "person_missing",
        kind: "suggestion",
        what: "pet-clash: Leash rule.",
      }),
      makeRow({
        id: "L2",
        record: "person_missing",
        kind: "next-time",
        what: "Ask about roof.",
        event: "2026-06-15",
      }),
    ]);
    const findings = await runFamilyCheckKinds(cli, wiki);
    expect(findings.map((item) => item.kind)).toEqual([
      "log-record-missing",
      "log-record-missing",
      "next-time-dated",
    ]);
  });
});
