import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isOwnerLogKind, isOwnerLogRow } from "agent-wiki-core/commands";
import { parseArchetypeKindName } from "../src/relationship/archetypes/table/text/rules.ts";
import { parseSuggestionKind } from "../src/relationship/weekly-log/kind-rules/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  type LogKind,
  type LogRowId,
  type WeeklyLogRow,
  coreLogKindNames,
  parseLogKind,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { parseWeeklyLogFileKey } from "../src/shared/local-day/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";
import { root, spawnCliJson, testTimeoutForCommands } from "./support/wiki.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const cliTimeout = testTimeoutForCommands(6);

const archetypesWithPetOwner = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    "pet-owner": {
      version: 1,
      about: "Fictional pet-owner archetype.",
      privacyLevel: "normal",
      sections: [],
      kinds: [
        { name: "pet-clash", means: "A disagreement about a shared pet." },
      ],
      questions: [],
    },
    neighbour: {
      version: 1,
      about: "Fictional neighbour archetype.",
      privacyLevel: "normal",
      sections: [],
      kinds: [{ name: "favour", means: "A neighbourly favour." }],
      questions: [],
    },
  },
});

const defaultRow: Readonly<Record<string, string>> = {
  id: "L1",
  date: "2026-05-10",
  week: "2026-W19",
  record: "person_ada",
  kind: "interaction",
  what: "Met at the garden gate.",
  event: "-",
  evidence: "chat:held-1",
  refs: "-",
  archetype: "-",
  level: "normal",
  seal: "-",
};

function makeRow(overrides: Readonly<Record<string, string>> = {}): string {
  const fields: Readonly<Record<string, string>> = {
    ...defaultRow,
    ...overrides,
  };
  return Object.keys(defaultRow)
    .map((key) => fields[key])
    .join("\t");
}

function writeLogFile(wiki: string, rows: readonly string[]): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

function writeDraftFile(rows: readonly string[]): string {
  const filePath = join(testFolder("capture-draft-"), "draft.tsv");
  writeFileSync(filePath, `${rows.join("\n")}\n`, "utf8");
  return filePath;
}

function mountedCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      labelWords: ["toxic"],
      clock: () => new Date(fixedClock),
    },
  });
}

async function seedWiki(options?: {
  readonly adaArchetypes?: readonly string[];
}) {
  const seeded = await writeRecordedBlocks([
    recordedChapter({
      key: "2026-04 April",
      heading: "2026-04 April · Spring notes",
      summaryLine:
        "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
      window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
      approved: "2026-05-01 by Ada",
      appearance: "approved",
    }),
  ]);
  writeFileSync(join(seeded.wiki, "archetypes.json"), archetypesWithPetOwner);
  if (options?.adaArchetypes !== undefined) {
    const adaPath = join(seeded.wiki, "wiki/people/ada-mercer.md");
    const archetypeList = options.adaArchetypes
      .map((name) => `  - ${name}`)
      .join("\n");
    writeFileSync(
      adaPath,
      readFileSync(adaPath, "utf8").replace(
        'record_id: "person_ada"\n---',
        `record_id: "person_ada"\narchetypes:\n${archetypeList}\n---`,
      ),
    );
  }
  writeFileSync(
    join(seeded.wiki, "wiki/people/grace-hopper.md"),
    relationshipPersonNote({ recordId: "person_grace" })
      .replaceAll("Ada Mercer", "Grace Hopper")
      .replace('summary: "Ada ', 'summary: "Grace '),
  );
  const cli = mountedCli(seeded.stateHome);
  await pushBatchInProcess(cli, seeded.wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-05-01T00:00:00Z", through: "2026-05-15T12:00:00Z" },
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

async function runFamilyCheckKinds(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
): Promise<readonly { readonly kind: string; readonly detail: string }[]> {
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return readFamilyCheckFindings(outcome.envelope.result.data).map((item) => ({
    kind: item.kind,
    detail: item.detail,
  }));
}

async function runDraftAuditFindings(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftRows: readonly string[],
): Promise<{
  readonly status: string;
  readonly findings: readonly {
    readonly kind: string;
    readonly detail: string;
  }[];
}> {
  const outcome = await cli.inProcess([
    "weekly-log",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
    writeDraftFile(draftRows),
  ]);
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from weekly-log plan --draft.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  const data = readObject(outcome.envelope.result.data, "data", (row) => row);
  const draft = readObject(data["draft"], "draft", (row) => row);
  const rawFindings = draft["findings"];
  if (!Array.isArray(rawFindings)) throw new Error("Expected draft.findings.");
  const findings = rawFindings.map((entry) => {
    const record = readObject(entry, "finding", (row) => row);
    return { kind: String(record["kind"]), detail: String(record["detail"]) };
  });
  return { status: String(draft["status"]), findings };
}

function parseRowsForTest(rows: readonly string[]): {
  readonly rows: readonly WeeklyLogRow[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
} {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) throw new Error("Invalid path/key.");
  const parsed = parseWeeklyLogFiles([
    { path, fileKey, text: `${[weeklyLogHeader, ...rows].join("\n")}\n` },
  ]);
  expect(parsed.findings).toEqual([]);
  const rowsById = new Map<LogRowId, WeeklyLogRow>();
  for (const row of parsed.rows) rowsById.set(row.id, row);
  return { rows: parsed.rows, rowsById };
}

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
      writeLogFile(wiki, [
        makeRow({ id: "L1", kind: "next-time", what: "Ask about books." }),
        makeRow({ id: "L2", kind, what, refs }),
      ]);
      const findings = await runFamilyCheckKinds(cli, wiki);
      expect(findings.map((item) => item.kind)).toEqual(["log-label-word"]);
    },
  );

  test("isOwnerLogKind matches literal oracle across all 21 core kinds and archetype kinds", () => {
    const expectedOwnerKinds = new Set(
      "conflict repair care correction done pattern-confirmed pattern-dismissed".split(
        " ",
      ),
    );
    const expectedNonOwnerKinds =
      "fact-new fact-change plan commitment booking trip health life-event milestone interaction preference gift next-time suggestion".split(
        " ",
      );
    expect(coreLogKindNames.length).toBe(21);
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

  test("next-time-dated emits once in family check and weekly-log plan --draft; event '-' passes", async () => {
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
    writeLogFile(wiki, [datedRow]);
    expect((await runFamilyCheckKinds(cli, wiki)).map((i) => i.kind)).toEqual([
      "next-time-dated",
    ]);
    writeLogFile(wiki, [cleanRow]);
    expect(await runFamilyCheckKinds(cli, wiki)).toEqual([]);
  });

  test("done-refs fires unmasked for empty refs, non-openable trip target, and cross-record target", async () => {
    const { wiki, cli } = await seedWiki();
    const storedTrip = makeRow({ id: "L1", kind: "trip", what: "Porto trip." });
    const graceNextTime = makeRow({
      id: "L2",
      record: "person_grace",
      kind: "next-time",
      what: "Ask Grace about seeds.",
    });
    writeLogFile(wiki, [storedTrip, graceNextTime]);

    const badDoneRows = [
      makeRow({ id: "L3", kind: "done", what: "Empty ref.", refs: "-" }),
      makeRow({ id: "L3", kind: "done", what: "Trip ref.", refs: "L1" }),
      makeRow({ id: "L3", kind: "done", what: "Grace ref.", refs: "L2" }),
    ];
    for (const badRow of badDoneRows) {
      const draftRes = await runDraftAuditFindings(cli, wiki, [badRow]);
      writeLogFile(wiki, [storedTrip, graceNextTime, badRow]);
      const checkRes = await runFamilyCheckKinds(cli, wiki);
      writeLogFile(wiki, [storedTrip, graceNextTime]);
      expect({
        draft: draftRes.findings.map((item) => item.kind),
        check: checkRes.map((item) => item.kind),
      }).toEqual({ draft: ["done-refs"], check: ["done-refs"] });
    }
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
    writeLogFile(wiki, storedOpenRows);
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
    writeLogFile(wiki, [...storedOpenRows, ...draftDoneRows]);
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
      writeLogFile(wiki, [badRow]);
      const checkFindings = await runFamilyCheckKinds(cli, wiki);
      expect(checkFindings.map((i) => i.kind)).toEqual(["suggestion-kind"]);
    },
  );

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
    writeLogFile(wiki, goodRows);
    expect(await runFamilyCheckKinds(cli, wiki)).toEqual([]);
  });
});
