import { describe, expect, test } from "bun:test";
import { unattendedRowFindings } from "../src/relationship/weekly-log/plan/draft-audit/unattended/rules.ts";
import type { WeeklyLogRow } from "../src/relationship/weekly-log/rules.ts";
import { makeRow, parseRowsForTest } from "./support/capture-log-kinds.ts";

const pushedLocator = "calendar:meet-1";
const reflectionLocator = "reflection:thought-1";
const ownWordsLocator = "journal:entry-1";
const heldSourceLocators: ReadonlySet<string> = new Set([
  pushedLocator,
  reflectionLocator,
  ownWordsLocator,
]);
const excludedSources: ReadonlySet<string> = new Set(["reflection", "journal"]);

const ownerKindDetail = (kind: string): string =>
  `Row kind "${kind}" is an owner kind. Repair: write it as a suggestion, or append it with the owner present.`;
const acceptingRowDetail =
  "This row accepts a suggestion, which makes it an owner-kind row. Repair: append it with the owner present.";
const nextTimeDetail =
  'Row kind "next-time" is something for the owner to raise or do, not an event or a fact. Repair: write it as a suggestion, or append it with the owner present.';
const pushedEvidenceDetail =
  "A row appended in unattended mode must cite pushed evidence that is not the owner's own words. Repair: cite the pushed item, or append it with the owner present.";

const existingLines = [
  makeRow({
    id: "L1",
    kind: "plan",
    what: "Plan a walk.",
    evidence: pushedLocator,
  }),
  makeRow({
    id: "L2",
    kind: "suggestion",
    what: "trip: Visit the coast.",
    evidence: pushedLocator,
  }),
];

function findingsFor(draftLines: readonly string[]) {
  const parsed = parseRowsForTest([...existingLines, ...draftLines]);
  const existingRows = parsed.rows.slice(0, existingLines.length);
  const rows = parsed.rows.slice(existingLines.length);
  expect(rows).toHaveLength(draftLines.length);
  return {
    rows,
    findings: unattendedRowFindings({
      rows,
      existingRows,
      heldSourceLocators,
      excludedSources,
    }),
  };
}

function lineOf(row: WeeklyLogRow | undefined): number {
  if (row === undefined) throw new Error("Expected a parsed draft row.");
  return row.line;
}

describe("unattended row rules: each condition broken alone", () => {
  test.each([
    {
      label: "a conflict row citing a pushed item",
      overrides: { kind: "conflict", what: "Argued about the gate." },
      kind: "owner-kind-unattended",
      detail: ownerKindDetail("conflict"),
    },
    {
      label: "a done row citing a pushed item",
      overrides: { kind: "done", what: "Walked by the river.", refs: "L1" },
      kind: "owner-kind-unattended",
      detail: ownerKindDetail("done"),
    },
    {
      label: "a trip row accepting a suggestion of trip through refs",
      overrides: { kind: "trip", what: "Went to the coast.", refs: "L2" },
      kind: "owner-kind-unattended",
      detail: acceptingRowDetail,
    },
    {
      label: "a next-time row citing a pushed calendar item",
      overrides: { kind: "next-time", what: "Ask about the coast." },
      kind: "next-time-unattended",
      detail: nextTimeDetail,
    },
    {
      label: "a trip row citing only a reflection locator",
      overrides: {
        kind: "trip",
        what: "Went to the coast.",
        evidence: reflectionLocator,
      },
      kind: "pushed-evidence-missing",
      detail: pushedEvidenceDetail,
    },
    {
      label: "a trip row citing only an own-words locator",
      overrides: {
        kind: "trip",
        what: "Went to the coast.",
        evidence: ownWordsLocator,
      },
      kind: "pushed-evidence-missing",
      detail: pushedEvidenceDetail,
    },
  ])(
    "$label gives exactly one finding of its kind",
    ({ overrides, kind, detail }) => {
      const { rows, findings } = findingsFor([
        makeRow({ id: "L3", evidence: pushedLocator, ...overrides }),
      ]);
      expect(findings).toEqual([
        { check: "draft-audit", kind, line: lineOf(rows[0]), detail },
      ]);
    },
  );

  test.each([
    {
      label: "a trip row citing a pushed calendar item",
      overrides: { kind: "trip", what: "Went to the coast." },
    },
    {
      label: "a suggestion of conflict citing a pushed item",
      overrides: {
        kind: "suggestion",
        what: "conflict: Argued about the gate.",
      },
    },
    {
      label: "a suggestion of next-time citing a pushed item",
      overrides: {
        kind: "suggestion",
        what: "next-time: Ask about the coast.",
      },
    },
  ])("$label gives no finding", ({ overrides }) => {
    const { findings } = findingsFor([
      makeRow({ id: "L3", evidence: pushedLocator, ...overrides }),
    ]);
    expect(findings).toEqual([]);
  });

  test("a draft that accepts its own suggestion gives owner-kind-unattended on the accepting row only", () => {
    const { rows, findings } = findingsFor([
      makeRow({
        id: "L3",
        kind: "suggestion",
        what: "trip: Visit the bay.",
        evidence: pushedLocator,
      }),
      makeRow({
        id: "L4",
        kind: "trip",
        what: "Went to the bay.",
        evidence: pushedLocator,
        refs: "L3",
      }),
    ]);
    expect(findings).toEqual([
      {
        check: "draft-audit",
        kind: "owner-kind-unattended",
        line: lineOf(rows[1]),
        detail: acceptingRowDetail,
      },
    ]);
  });
});

const everyCoreKind = [
  "correction",
  "done",
  "fact-change",
  "pattern-confirmed",
  "pattern-dismissed",
  "fact-new",
  "plan",
  "commitment",
  "booking",
  "trip",
  "health",
  "life-event",
  "milestone",
  "interaction",
  "preference",
  "gift",
  "conflict",
  "repair",
  "next-time",
  "care",
  "suggestion",
  "owner-note",
] as const;
const referenceRequiredKinds: ReadonlySet<string> = new Set([
  "correction",
  "done",
  "fact-change",
  "pattern-confirmed",
  "pattern-dismissed",
]);
const ownerKinds: ReadonlySet<string> = new Set([
  "conflict",
  "repair",
  "care",
  "correction",
  "done",
  "pattern-confirmed",
  "pattern-dismissed",
]);
const evidenceCases = [
  { evidence: pushedLocator, pushed: true },
  { evidence: `${reflectionLocator}, ${pushedLocator}`, pushed: true },
  { evidence: reflectionLocator, pushed: false },
  { evidence: ownWordsLocator, pushed: false },
  { evidence: `${reflectionLocator}, ${ownWordsLocator}`, pushed: false },
  { evidence: "calendar:meet-9", pushed: false },
  { evidence: "chapter 2026-04", pushed: false },
  { evidence: `link x${"0".repeat(24)}`, pushed: false },
] as const;

function expectedFindings(input: {
  readonly kind: string;
  readonly accepting: boolean;
  readonly pushed: boolean;
}): readonly { readonly kind: string; readonly detail: string }[] {
  const owner = ownerKinds.has(input.kind)
    ? [{ kind: "owner-kind-unattended", detail: ownerKindDetail(input.kind) }]
    : input.accepting
      ? [{ kind: "owner-kind-unattended", detail: acceptingRowDetail }]
      : [];
  const nextTime =
    input.kind === "next-time"
      ? [{ kind: "next-time-unattended", detail: nextTimeDetail }]
      : [];
  const evidence = input.pushed
    ? []
    : [{ kind: "pushed-evidence-missing", detail: pushedEvidenceDetail }];
  return [...owner, ...nextTime, ...evidence];
}

describe("unattended row rules over every core kind, evidence mix and accepting ref", () => {
  const cases = everyCoreKind.flatMap((kind) =>
    evidenceCases.flatMap(({ evidence, pushed }) =>
      [false, true].flatMap((accepting) =>
        accepting && kind === "suggestion"
          ? []
          : [{ kind, evidence, pushed, accepting }],
      ),
    ),
  );

  test(`${String(cases.length)} generated rows each give the findings a test-owned table predicts`, () => {
    expect(cases).toHaveLength(everyCoreKind.length * 16 - 8);
    const mismatches = cases.flatMap((entry) => {
      const suggestionLine = makeRow({
        id: "L3",
        kind: "suggestion",
        what: `${entry.kind}: Proposed by the night.`,
        evidence: pushedLocator,
      });
      const refs = entry.accepting
        ? "L3"
        : referenceRequiredKinds.has(entry.kind)
          ? "L1"
          : "-";
      const rowLine = makeRow({
        id: "L4",
        kind: entry.kind,
        what: "Something happened.",
        evidence: entry.evidence,
        refs,
      });
      const { findings } = findingsFor([suggestionLine, rowLine]);
      const actual = findings.map((finding) => ({
        kind: finding.kind,
        detail: finding.detail,
      }));
      const expected = expectedFindings(entry);
      return Bun.deepEquals(actual, expected)
        ? []
        : [{ case: entry, actual, expected }];
    });
    expect(mismatches).toEqual([]);
  });
});
