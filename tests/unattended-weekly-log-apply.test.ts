import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  makeRow,
  runFamilyCheckKinds,
  seedWiki,
  writeDraftFile,
} from "./support/capture-log-kinds.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { readObject } from "./support/json.ts";
import {
  parseProcessEnvelope,
  resultOf,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { reflectionAddArgs, writeTextFile } from "./support/reflection-add.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  dataOf,
  runRelationshipRoute,
  unattendedVariable,
} from "./support/unattended-runs.ts";

const pushedLocator = "chat:held-1";
const ownerKindDetail = (kind: string): string =>
  `Row kind "${kind}" is an owner kind. Repair: write it as a suggestion, or append it with the owner present.`;
const acceptingRowDetail =
  "This row accepts a suggestion, which makes it an owner-kind row. Repair: append it with the owner present.";
const nextTimeDetail =
  'Row kind "next-time" is something for the owner to raise or do, not an event or a fact. Repair: write it as a suggestion, or append it with the owner present.';
const pushedEvidenceDetail =
  "A row appended in unattended mode must cite pushed evidence that is not the owner's own words. Repair: cite the pushed item, or append it with the owner present.";

async function seededLog() {
  const seeded = await seedWiki();
  const applied = await seeded.cli.inProcess([
    ...applyArguments(seeded.wiki),
    writeDraftFile([
      makeRow({ id: "L1", kind: "next-time", what: "Ask about garden." }),
      makeRow({ id: "L2", kind: "suggestion", what: "trip: Visit the coast." }),
    ]),
  ]);
  if (applied.kind !== "envelope") throw new Error("Expected an envelope.");
  expect(applied.exitCode, applied.envelope.message).toBe(0);
  const captured = await seeded.cli.inProcess([
    ...reflectionAddArgs(
      seeded.wiki,
      writeTextFile(testFolder("unattended-log-"), "words.txt", "Calm day."),
    ),
  ]);
  if (captured.kind !== "envelope") throw new Error("Expected an envelope.");
  expect(captured.exitCode, captured.envelope.message).toBe(0);
  const reflection = storedIn(seeded.stateHome).items.find(
    (item) => item.source === "reflection",
  );
  if (reflection === undefined) throw new Error("Expected a reflection.");
  const logPath = join(seeded.wiki, "weekly-log", "2026.tsv");
  return { ...seeded, logPath, reflectionLocator: reflection.locator };
}

function applyArguments(wiki: string): readonly string[] {
  return [
    "weekly-log",
    "apply",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
  ];
}

function planArguments(wiki: string): readonly string[] {
  return [
    "weekly-log",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
  ];
}

function refusedRows(reflectionLocator: string) {
  return [
    {
      label: "a conflict row",
      fields: { kind: "conflict", what: "Argued about the gate." },
      kind: "owner-kind-unattended",
      detail: ownerKindDetail("conflict"),
    },
    {
      label: "a done row",
      fields: { kind: "done", what: "Asked about garden.", refs: "L1" },
      kind: "owner-kind-unattended",
      detail: ownerKindDetail("done"),
    },
    {
      label: "a trip row accepting the trip suggestion",
      fields: { kind: "trip", what: "Went to the coast.", refs: "L2" },
      kind: "owner-kind-unattended",
      detail: acceptingRowDetail,
    },
    {
      label: "a next-time row",
      fields: { kind: "next-time", what: "Ask about the coast." },
      kind: "next-time-unattended",
      detail: nextTimeDetail,
    },
    {
      label: "a trip row citing only the reflection",
      fields: {
        kind: "trip",
        what: "Went to the hills.",
        evidence: reflectionLocator,
      },
      kind: "pushed-evidence-missing",
      detail: pushedEvidenceDetail,
    },
  ] as const;
}

function draftLine(fields: Readonly<Record<string, string>>): string {
  return makeRow({ id: "L3", evidence: pushedLocator, ...fields });
}

function draftFindings(data: unknown): unknown {
  const draft = readObject(
    readObject(data, "data", (row) => row)["draft"],
    "draft",
    (row) => row,
  );
  return draft["findings"];
}

const cleanRows = [
  makeRow({
    id: "L3",
    kind: "trip",
    what: "Went to the river.",
    evidence: pushedLocator,
  }),
  makeRow({
    id: "L4",
    kind: "suggestion",
    what: "conflict: Argued about the gate.",
    evidence: pushedLocator,
  }),
];

describe("weekly-log apply and weekly-log plan --draft in unattended mode", () => {
  test(
    "each refused row, in its own draft, is refused on DOMAIN_WIKI_WRITE_REFUSED with its finding on line 1 by --unattended and by WIKI_UNATTENDED alone, the log bytes unchanged, and plan --draft lists the same finding by the option and by the variable",
    async () => {
      const seeded = await seededLog();
      const logBefore = readFileSync(seeded.logPath);
      for (const row of refusedRows(seeded.reflectionLocator)) {
        const draftPath = writeDraftFile([draftLine(row.fields)]);
        const finding = {
          check: "draft-audit",
          kind: row.kind,
          line: 1,
          detail: row.detail,
        };
        const runs = [
          runRelationshipRoute(seeded.stateHome, [
            ...applyArguments(seeded.wiki),
            draftPath,
            "--unattended",
          ]),
          runRelationshipRoute(
            seeded.stateHome,
            [...applyArguments(seeded.wiki), draftPath],
            unattendedVariable,
          ),
        ];
        for (const run of runs) {
          expect(run.exitCode, `${row.label}: ${run.stderr}${run.stdout}`).toBe(
            3,
          );
          expect(resultOf(run)).toMatchObject({
            causeCode: "DOMAIN_WIKI_WRITE_REFUSED",
            data: { findings: [finding] },
          });
        }
        expect(readFileSync(seeded.logPath)).toEqual(logBefore);
        const plannedByOption = runRelationshipRoute(seeded.stateHome, [
          ...planArguments(seeded.wiki),
          draftPath,
          "--unattended",
        ]);
        expect(draftFindings(dataOf(plannedByOption))).toEqual([finding]);
        const plannedByVariable = runRelationshipRoute(
          seeded.stateHome,
          [...planArguments(seeded.wiki), draftPath],
          unattendedVariable,
        );
        expect(draftFindings(dataOf(plannedByVariable))).toEqual([finding]);
      }
    },
    testTimeoutForCommands(26),
  );

  test.each([
    { label: "--unattended", argv: ["--unattended"], extraEnv: {} },
    { label: "WIKI_UNATTENDED", argv: [], extraEnv: unattendedVariable },
  ])(
    "$label appends the clean trip row and the suggestion of conflict, sealed, and family check reads them back with no finding",
    async ({ argv, extraEnv }) => {
      const seeded = await seededLog();
      const run = runRelationshipRoute(
        seeded.stateHome,
        [...applyArguments(seeded.wiki), writeDraftFile(cleanRows), ...argv],
        extraEnv,
      );
      expect(dataOf(run)).toEqual({
        status: "written",
        file: "weekly-log/2026.tsv",
        rowIds: ["L3", "L4"],
      });
      const appended = readFileSync(seeded.logPath, "utf8")
        .trimEnd()
        .split("\n")
        .slice(-2);
      expect(appended.map((line) => line.split("\t")[4])).toEqual([
        "trip",
        "suggestion",
      ]);
      expect(appended.map((line) => line.split("\t")[11])).not.toContain("-");
      expect(await runFamilyCheckKinds(seeded.cli, seeded.wiki)).toEqual([]);
    },
    testTimeoutForCommands(6),
  );

  test(
    "attended, plan --draft accepts every refused row and apply appends them all in one draft",
    async () => {
      const seeded = await seededLog();
      const rows = refusedRows(seeded.reflectionLocator).map((row, index) =>
        makeRow({
          evidence: pushedLocator,
          ...row.fields,
          id: `L${String(index + 3)}`,
        }),
      );
      for (const row of rows) {
        const planned = runRelationshipRoute(seeded.stateHome, [
          ...planArguments(seeded.wiki),
          writeDraftFile([row.replace(/^L\d+/, "L3")]),
        ]);
        expect(draftFindings(dataOf(planned))).toEqual([]);
      }
      const applied = runRelationshipRoute(seeded.stateHome, [
        ...applyArguments(seeded.wiki),
        writeDraftFile(rows),
      ]);
      expect(dataOf(applied)).toMatchObject({
        status: "written",
        rowIds: ["L3", "L4", "L5", "L6", "L7"],
      });
    },
    testTimeoutForCommands(8),
  );

  test(
    "weekly-log plan --unattended without --draft is a usage refusal",
    async () => {
      const seeded = await seededLog();
      const run = runRelationshipRoute(seeded.stateHome, [
        "weekly-log",
        "plan",
        "--wiki",
        seeded.wiki,
        "--record",
        "person_ada",
        "--unattended",
      ]);
      expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(2);
      expect(resultOf(run)["causeCode"]).toBe("USAGE_INVALID_INVOCATION");
      expect(parseProcessEnvelope(run)["message"]).toBe(
        "The option --unattended needs the option --draft as well.",
      );
    },
    testTimeoutForCommands(2),
  );

  test(
    "WIKI_UNATTENDED without --draft changes nothing on weekly-log plan: the same data as without it",
    async () => {
      const seeded = await seededLog();
      const argv = [
        "weekly-log",
        "plan",
        "--wiki",
        seeded.wiki,
        "--record",
        "person_ada",
      ];
      const attended = dataOf(runRelationshipRoute(seeded.stateHome, argv));
      expect(attended).toMatchObject({
        pendingSuggestions: [{ id: "L2", proposedKind: "trip" }],
      });
      expect(
        dataOf(
          runRelationshipRoute(seeded.stateHome, argv, unattendedVariable),
        ),
      ).toEqual(attended);
    },
    testTimeoutForCommands(3),
  );

  test(
    "an unattended finding on line 1 and an audit finding on line 2 are listed in line order",
    async () => {
      const seeded = await seededLog();
      const draftPath = writeDraftFile([
        draftLine({ kind: "conflict", what: "Argued about the gate." }),
        makeRow({
          id: "L4",
          kind: "trip",
          what: "Went to the coast.",
          evidence: "chat:never-pushed",
        }),
      ]);
      const planned = runRelationshipRoute(seeded.stateHome, [
        ...planArguments(seeded.wiki),
        draftPath,
        "--unattended",
      ]);
      const findings = draftFindings(dataOf(planned));
      expect(findings).toMatchObject([
        { line: 1, kind: "owner-kind-unattended" },
        { line: 2 },
        { line: 2, kind: "pushed-evidence-missing" },
      ]);
    },
    testTimeoutForCommands(2),
  );
});
