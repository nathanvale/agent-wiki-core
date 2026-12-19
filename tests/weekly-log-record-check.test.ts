import { describe, expect, test } from "bun:test";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import {
  runRelationshipFamilyCheck,
  twoPersonWiki,
  validHeader,
  weeklyLogRow,
  writeLogFile,
} from "./support/weekly-log-family-check.ts";

describe("weekly-log family check: record ID and contact checks", () => {
  test("accepts a hyphenated row record cell while treating a hyphenated header ID as not a filed record, refuses '-', and rejects contact values without echoing them", async () => {
    const hyphenatedWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person-ada",
        }),
      },
    });
    writeLogFile(
      hyphenatedWiki,
      "2026.tsv",
      `${validHeader}\n${weeklyLogRow({ record: "person-ada" })}\n`,
    );
    expect(await runRelationshipFamilyCheck(hyphenatedWiki)).toEqual([
      {
        path: "weekly-log/2026.tsv",
        check: "weekly-log",
        kind: "log-record-missing",
        line: 2,
        detail:
          'weekly-log/2026.tsv:2: Record "person-ada" does not resolve to one filed record.',
      },
    ]);

    const hyphenCellWiki = twoPersonWiki();
    writeLogFile(
      hyphenCellWiki,
      "2026.tsv",
      `${validHeader}\n${weeklyLogRow({ record: "-" })}\n`,
    );
    const hyphenFindings = await runRelationshipFamilyCheck(hyphenCellWiki);
    expect(hyphenFindings).toEqual([
      {
        path: "weekly-log/2026.tsv",
        check: "weekly-log",
        kind: "log-row-record",
        line: 2,
        detail:
          "weekly-log/2026.tsv:2: Invalid record ID; expected a valid record ID.",
      },
    ]);

    const contactRecords = [
      "ada@example.com",
      "+61412345678",
      "0412345678",
    ] as const;
    for (const record of contactRecords) {
      const wiki = twoPersonWiki();
      writeLogFile(
        wiki,
        "2026.tsv",
        `${validHeader}\n${weeklyLogRow({ record })}\n`,
      );
      const findings = await runRelationshipFamilyCheck(wiki);
      expect(findings).toEqual([
        {
          path: "weekly-log/2026.tsv",
          check: "weekly-log",
          kind: "log-row-record",
          line: 2,
          detail: "weekly-log/2026.tsv:2: Record ID contains a contact value.",
        },
      ]);
      expect(findings[0]?.detail).not.toContain(record);
    }
  });

  test("carriage return on line 2 does not hide valid line 3 from record and contact audits", async () => {
    const wiki = twoPersonWiki();
    const line2 = `${weeklyLogRow({ id: "L1" })}\r`;
    const line3 = weeklyLogRow({
      id: "L2",
      record: "person_unfiled_guest",
      what: "Left number 0412 345 678 at the gate.",
    });
    writeLogFile(wiki, "2026.tsv", `${validHeader}\n${line2}\n${line3}\n`);
    const findings = await runRelationshipFamilyCheck(wiki);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "log-row-shape",
      "log-record-missing",
      "log-contact-value",
    ]);
    expect(findings[0]?.detail).toBe(
      "weekly-log/2026.tsv:2: Carriage return characters are not allowed; use LF line endings.",
    );
  });
});
