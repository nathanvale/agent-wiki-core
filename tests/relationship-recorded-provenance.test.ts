import { describe, expect, test } from "bun:test";
import {
  approvedChapterPlain,
  briefPlain,
  chapterFields,
  checkRecordedBlocks,
  draftChapterPlain,
  singleClaimApprovedChapterPlain,
  validEvidenceBasis,
} from "./support/relationship-recorded.ts";
import type { RecordedBlockSpec } from "./support/relationship-recorded.ts";

describe("spec C check 3: provenance field shape and generated matrix", () => {
  test("reports shape findings for malformed provenance fields, fields out of order, unknown fields and missing approved field", async () => {
    const cases: readonly {
      readonly name: string;
      readonly block: RecordedBlockSpec;
      readonly expectedKind: string;
    }[] = [
      {
        name: "empty provenance fields",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
        },
        expectedKind: "shape-provenance-malformed",
      },
      {
        name: "approved chapter missing approved field",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({ approved: null }),
        },
        expectedKind: "shape-provenance-missing-field",
      },
      {
        name: "draft chapter carrying approved field",
        block: {
          key: "2026-10 Q4 Oct to Dec",
          plain: draftChapterPlain,
          appearance: "draft",
          fields: chapterFields({
            window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
            counted: "42 texts, 10 emails",
            claimEvidence: "1: chat:m-1",
            approved: "2026-11-21 by Ada",
          }),
        },
        expectedKind: "shape-provenance-unknown-field",
      },
      {
        name: "unknown field in chapter provenance",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: `${chapterFields()}; extra field 1`,
        },
        expectedKind: "shape-provenance-unknown-field",
      },
      {
        name: "field out of order in chapter provenance",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: [
            "counted 12 texts",
            "window 2026-07-01 to 2026-09-30 Europe/Lisbon",
            "written episodes 1",
            "other episodes 0",
            "reflections 0",
            "coverage gaps none",
            "read-through 10",
            `evidence basis ${validEvidenceBasis}`,
            "claim evidence 1: chat:m-1",
            "approved 2026-10-03 by Ada",
          ].join("; "),
        },
        expectedKind: "shape-provenance-order",
      },
      {
        name: "malformed window time zone",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({
            window: "2026-07-01 to 2026-09-30 Not/AZone",
          }),
        },
        expectedKind: "shape-provenance-malformed",
      },
      {
        name: "counted folded into other",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({
            counted: "30 texts, 20 emails, 10 voice notes and 5 other",
          }),
        },
        expectedKind: "shape-provenance-malformed",
      },
      {
        name: "leading zero on integer count",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({ writtenEpisodes: "01" }),
        },
        expectedKind: "shape-provenance-malformed",
      },
      {
        name: "malformed coverage gap range with same start and end",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({
            coverageGaps: "chat 2026-07-05 to 2026-07-05",
          }),
        },
        expectedKind: "shape-provenance-malformed",
      },
      {
        name: "malformed evidence basis",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({ evidenceBasis: "v1:sha256:short" }),
        },
        expectedKind: "shape-provenance-malformed",
      },
      {
        name: "claim evidence positions not strictly ascending",
        block: {
          key: "2026-07 Q3 Jul to Sep",
          plain: approvedChapterPlain,
          appearance: "approved",
          fields: chapterFields({
            claimEvidence: "2: chat:m-2 | 1: chat:m-1",
          }),
        },
        expectedKind: "shape-provenance-malformed",
      },
      {
        name: "brief with unknown field",
        block: {
          key: "The story so far",
          plain: briefPlain,
          appearance: "generated",
          fields:
            "claim evidence 1: chapter 2026-07; window 2026-07-01 to 2026-09-30 UTC",
        },
        expectedKind: "shape-provenance-unknown-field",
      },
      {
        name: "brief with read before claim evidence",
        block: {
          key: "The story so far",
          plain: briefPlain,
          appearance: "generated",
          fields: "read 2026-10-04; claim evidence 1: chapter 2026-07",
        },
        expectedKind: "shape-provenance-order",
      },
    ];

    for (const testCase of cases) {
      const findings = await checkRecordedBlocks([testCase.block]);
      expect(
        findings.map((finding) => finding.kind),
        testCase.name,
      ).toContain(testCase.expectedKind);
    }
  });

  test("generated matrix of reserved field positions and evidence entry shapes holds", async () => {
    const baseOrderedFields = [
      "window 2026-07-01 to 2026-09-30 Europe/Lisbon",
      "counted 12 texts",
      "written episodes 2",
      "other episodes 0",
      "reflections 1",
      "coverage gaps none",
      "read-through 12",
      `evidence basis ${validEvidenceBasis}`,
      "claim evidence 1: chat:m-1",
      "approved 2026-10-03 by Ada",
    ] as const;

    const revisedSingleClaimPlain = singleClaimApprovedChapterPlain.replace(
      "approved by Ada",
      "approved by Ada · revised 5 Oct 2026\nRevised because: Late notes arrived.",
    );

    const reservedInsertions: readonly {
      readonly fields: readonly string[];
      readonly plain?: string;
      readonly validIndex: number;
      readonly wrongIndex: number;
    }[] = [
      {
        fields: ["skipped 2026-05-01 to 2026-05-31"],
        validIndex: 1,
        wrongIndex: 2,
      },
      { fields: ["remembered later 2"], validIndex: 5, wrongIndex: 4 },
      { fields: ["log rows 4 through L9"], validIndex: 5, wrongIndex: 6 },
      {
        fields: ["archetype versions partner@1"],
        validIndex: 5,
        wrongIndex: 7,
      },
      {
        fields: ["recalled ideas Book: One / Two / Three"],
        validIndex: 9,
        wrongIndex: 8,
      },
      {
        fields: ["revised 2026-10-05", `replaces ${validEvidenceBasis}`],
        plain: revisedSingleClaimPlain,
        validIndex: 10,
        wrongIndex: 9,
      },
      { fields: ["links 1"], validIndex: 10, wrongIndex: 9 },
    ];

    for (const entry of reservedInsertions) {
      const label = entry.fields.join("; ");
      const chapterPlain = entry.plain ?? singleClaimApprovedChapterPlain;
      const validList: string[] = [...baseOrderedFields];
      validList.splice(entry.validIndex, 0, ...entry.fields);
      const validFindings = await checkRecordedBlocks([
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: chapterPlain,
          appearance: "approved",
          fields: validList.join("; "),
        },
      ]);
      expect(validFindings, `valid reserved: ${label}`).toEqual([]);

      const wrongList: string[] = [...baseOrderedFields];
      wrongList.splice(entry.wrongIndex, 0, ...entry.fields);
      const wrongFindings = await checkRecordedBlocks([
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: chapterPlain,
          appearance: "approved",
          fields: wrongList.join("; "),
        },
      ]);
      expect(
        wrongFindings.map((finding) => finding.kind),
        `misplaced reserved: ${label}`,
      ).toContain("shape-provenance-order");
    }

    const malformedLinksFindings = await checkRecordedBlocks([
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: singleClaimApprovedChapterPlain,
        appearance: "approved",
        fields: [...baseOrderedFields, "links l-1"].join("; "),
      },
    ]);
    expect(
      malformedLinksFindings.map((finding) => finding.kind),
      "malformed links field",
    ).toEqual(["shape-provenance-malformed"]);

    const validEntries = [
      "chat:m-1",
      "mail:inbox/2026-07/42",
      "signal-2:abc_99",
      "chapter:2026-10",
      "chapter 2026-04",
      "chapter 2025-12",
    ] as const;

    for (const entry of validEntries) {
      const findings = await checkRecordedBlocks([
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({
            counted: "12 texts",
            claimEvidence: `1: ${entry}`,
          }),
        },
      ]);
      expect(findings, `valid evidence entry: ${entry}`).toEqual([]);
    }

    const invalidEntries = [
      "Chat:m-1",
      "1chat:m-1",
      "chat_app:m-1",
      "chat:",
      ":m-1",
      "not-a-locator",
      "chapter 2026-13",
      "chapter 2026-00",
      "log 2026-W30-01",
      "memo l-0001",
    ] as const;

    for (const entry of invalidEntries) {
      const findings = await checkRecordedBlocks([
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({
            counted: "12 texts",
            claimEvidence: `1: ${entry}`,
          }),
        },
      ]);
      expect(
        findings.map((finding) => finding.kind),
        `invalid evidence entry: ${entry}`,
      ).toEqual(["evidence-unknown-entry"]);
    }

    const malformedLinkEntryFindings = await checkRecordedBlocks([
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: singleClaimApprovedChapterPlain,
        appearance: "approved",
        fields: chapterFields({
          counted: "12 texts",
          claimEvidence: "1: link l-0001",
        }),
      },
    ]);
    expect(
      malformedLinkEntryFindings.map((finding) => finding.kind),
      "malformed link evidence entry",
    ).toEqual(["evidence-link-malformed"]);
  });
});
