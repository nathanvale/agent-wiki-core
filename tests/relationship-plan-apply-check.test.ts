import { describe, expect, test } from "bun:test";
import {
  buildDraftWithFrontMatter,
  draftAuditClock,
} from "./support/chapter-apply.ts";
import { readDraftAudit, writeDraftFile } from "./support/draft-audit.ts";
import { pushArguments } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  createSliceHarness,
  sliceMessages,
} from "./support/relationship-plan-apply-check.ts";
import type {
  ExecutionMode,
  SlicePerson,
  SurfaceKind,
} from "./support/relationship-plan-apply-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const monthSpecs = {
  "2025-11": {
    heading: "2025-11 November",
    from: "2025-11-01T00:00:00Z",
    through: "2025-12-01T00:00:00Z",
  },
  "2025-12": {
    heading: "2025-12 December",
    from: "2025-12-01T00:00:00Z",
    through: "2026-01-01T00:00:00Z",
  },
} as const;

const realProcessTimeout = testTimeoutForCommands(8);

const primaryPerson: SlicePerson = {
  recordId: "person_ada",
  fullName: "Ada Mercer",
  firstName: "Ada",
  notePath: "wiki/people/ada-mercer.md",
  initialSummary: "Ada is a friend from the allotment garden.",
  proposedSummary: "Ada traded autumn compost tips at the allotment.",
  clock: draftAuditClock,
  monthKey: "2025-11",
  momentTitle: "Autumn beds mulched",
  messages: sliceMessages("nov", [
    "2025-11-06T10:00:00Z",
    "2025-11-18T14:30:00Z",
  ]),
};

async function runRelationshipSlice(
  surfaceKind: SurfaceKind,
  executionMode: ExecutionMode,
  person: SlicePerson,
): Promise<void> {
  const harness = createSliceHarness(surfaceKind, executionMode, person);
  const month = monthSpecs[person.monthKey];
  const closingDay = person.clock.slice(0, 10);
  const recordArgs = ["--wiki", harness.wiki, "--record", person.recordId];

  const pushData = await harness.runStep(
    pushArguments(harness.wiki, {
      version: 1,
      source: "chat",
      window: { from: month.from, through: month.through },
      records: [person.recordId],
      items: person.messages.map((message) => ({
        id: message.id,
        kind: "interaction",
        record: person.recordId,
        channel: "direct",
        locator: message.locator,
        occurred: message.occurred,
      })),
    }),
    "SUCCESS_COMPLETED",
  );
  expect(pushData).toEqual({
    added: person.messages.length,
    revised: 0,
    unchanged: 0,
    retracted: 0,
    retractionsUnchanged: 0,
    storeEpoch: 0,
    window: { from: month.from, through: month.through },
    readThrough: person.messages.length,
    accepts: { version: 1, addition: 4 },
    parties: [],
    records: [
      {
        record: person.recordId,
        coveredTo: month.through,
        coverageGaps: [],
      },
    ],
  });

  const planData = readObject(
    await harness.runStep(
      ["chapter", "plan", ...recordArgs],
      "SUCCESS_UNCHANGED",
    ),
    "plan data",
    (fields) => fields,
  );
  const chapterKey = readString(planData["chapterKey"], "plan.chapterKey");
  const summaryStem = readString(planData["summaryStem"], "plan.summaryStem");
  const provenanceStem = readString(
    planData["provenanceStem"],
    "plan.provenanceStem",
  );
  expect(planData["due"]).toBe(true);
  expect(chapterKey).toBe(person.monthKey);
  expect(summaryStem).not.toBe("");
  expect(provenanceStem).not.toBe("");

  const chapterHeading = `${month.heading} · ${person.momentTitle}`;
  const draftChapterPlain = [
    `### ${chapterHeading}`,
    `${summaryStem} · approved by ${person.firstName}`,
    "",
    `- Observed: ${person.firstName} shared an update during the month.`,
  ].join("\n");
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(person.proposedSummary, [
      [
        draftChapterPlain,
        `provenance: ${provenanceStem}; claim evidence 1: ${person.messages[0].locator}; approved ${closingDay} by ${person.firstName}`,
      ].join("\n"),
    ]),
  );
  const draftArgs = [...recordArgs, "--draft", draftPath];

  const auditData = await harness.runStep(
    ["chapter", "plan", ...draftArgs],
    "SUCCESS_UNCHANGED",
  );
  expect(readDraftAudit(auditData)).toEqual({
    status: "awaiting-approval",
    findings: [],
  });

  const firstApplyData = await harness.runStep(
    ["chapter", "apply", ...draftArgs],
    "SUCCESS_COMPLETED",
  );
  expect(firstApplyData).toEqual({
    status: "written",
    record: person.recordId,
    headingsWritten: ["The story so far", "Coming up", chapterHeading],
    chapterKey,
    location: person.notePath,
  });

  const noteChapterPlain = await harness.readNoteChapterPlain(
    person.recordId,
    month.heading,
  );
  expect(Buffer.from(noteChapterPlain, "utf8")).toEqual(
    Buffer.from(draftChapterPlain, "utf8"),
  );

  const checkData = await harness.runStep(
    ["family", "check", "--wiki", harness.wiki],
    "SUCCESS_UNCHANGED",
  );
  expect(checkData).toEqual({
    notes: 1,
    findings: [],
    noteNameNotApplicable: 0,
    ...(surfaceKind === "memory"
      ? {
          skippedChecks: [
            "note-contract",
            "header-key-order",
            "heading-rule",
            "variant",
            "note-name",
            "wiki-rule",
          ],
        }
      : {}),
  });

  const secondApplyData = await harness.runStep(
    ["chapter", "apply", ...draftArgs],
    "SUCCESS_COMPLETED",
  );
  expect(secondApplyData).toEqual({
    status: "unchanged",
    record: person.recordId,
    headingsWritten: [],
    chapterKey: null,
    location: person.notePath,
  });
}

describe("relationship slice", () => {
  test("passes all seven steps on the Obsidian adapter in process", async () => {
    await runRelationshipSlice("obsidian", "in-process", primaryPerson);
  });

  test(
    "passes all seven steps on the Obsidian adapter as a real process",
    async () => {
      await runRelationshipSlice("obsidian", "real-process", primaryPerson);
    },
    realProcessTimeout,
  );

  test("passes all seven steps on the in-memory surface in process", async () => {
    await runRelationshipSlice("memory", "in-process", primaryPerson);
  });

  test(
    "passes all seven steps on the in-memory surface as a real process",
    async () => {
      await runRelationshipSlice("memory", "real-process", primaryPerson);
    },
    realProcessTimeout,
  );

  test("property class: passes all seven steps across people, months, message counts and both surfaces", async () => {
    const cases: readonly SlicePerson[] = [
      {
        recordId: "person_ben",
        fullName: "Ben Carter",
        firstName: "Ben",
        notePath: "wiki/people/ben-carter.md",
        initialSummary: "Ben is a neighbour from the bike shed.",
        proposedSummary: "Ben is a neighbour who lent a spoke wrench.",
        clock: draftAuditClock,
        monthKey: "2025-11",
        momentTitle: "Spoke wrench lent",
        messages: sliceMessages("ben", ["2025-11-04T09:15:00Z"]),
      },
      {
        recordId: "person_cora",
        fullName: "Cora Finch",
        firstName: "Cora",
        notePath: "wiki/people/cora-finch.md",
        initialSummary: "Cora is a colleague from the print workshop.",
        proposedSummary: "Cora shared paper stock notes in winter.",
        clock: "2026-06-05T12:00:00Z",
        monthKey: "2025-12",
        momentTitle: "Winter ink proofs",
        messages: sliceMessages("cora", [
          "2025-12-03T11:00:00Z",
          "2025-12-12T16:00:00Z",
          "2025-12-21T18:00:00Z",
        ]),
      },
    ];
    for (const testPerson of cases) {
      await runRelationshipSlice("obsidian", "in-process", testPerson);
      await runRelationshipSlice("memory", "in-process", testPerson);
    }
  });
});
