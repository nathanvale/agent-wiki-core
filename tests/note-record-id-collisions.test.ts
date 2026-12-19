import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkRecordId } from "agent-wiki-core/note-name";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import {
  filedRecords,
  resolveFiledRecord,
} from "../src/shared/record-resolution.ts";
import {
  exampleAreaNote,
  exampleAreaNoteWithRecordId,
  makeRecordIdCli,
  makeRecordIdWiki,
  readSinglePlanEntry as planEntryFrom,
} from "./support/note-record-id.ts";

const familyFreeHolderWithoutFamily = [
  "---",
  'title: "Outside"',
  'summary: "Family-free holder without a family header."',
  'created: "2026-10-01"',
  "tags: [example-wiki]",
  "record_id: area_example",
  "---",
  "",
  "# Outside",
  "",
].join("\n");

describe("AC-04 & AC-16: holders and lost record ID markers", () => {
  test("AC-04: refuses family-folder holder, shared holder, family-free holder, unclear candidate, and planted holder between plan and apply", async () => {
    const cli = makeRecordIdCli();
    const holderNote = exampleAreaNoteWithRecordId.replace(
      'title: "Example"',
      'title: "Other"',
    );
    const holderCases: readonly {
      readonly label: string;
      readonly notes: Readonly<Record<string, string>>;
      readonly expectedSubstring: string;
    }[] = [
      {
        label: "family-folder-holder",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/other.md": holderNote,
        },
        expectedSubstring: "wiki/areas/other.md",
      },
      {
        label: "shared-holder",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/one.md": holderNote,
          "wiki/areas/two.md": holderNote,
        },
        expectedSubstring: "shared",
      },
      {
        label: "family-free-holder",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/free/outside.md": holderNote,
        },
        expectedSubstring: "wiki/free/outside.md",
      },
      {
        label: "unclear-candidate",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/broken.md":
            "---\nfamily: [broken\nrecord_id: area_example\n---\n\n# Broken\n",
        },
        expectedSubstring: "wiki/areas/broken.md",
      },
    ];

    for (const item of holderCases) {
      const wiki = makeRecordIdWiki(item.notes);
      const res = await cli.inProcess([
        "note",
        "record-id",
        "plan",
        "--wiki",
        wiki,
        "--note",
        "wiki/areas/example.md",
      ]);
      expect(res.kind, item.label).toBe("envelope");
      if (res.kind !== "envelope") continue;
      expect(res.exitCode, `${item.label}: ${res.envelope.message}`).toBe(3);
      expect(res.envelope.message, item.label).toContain("record-id-held");
      expect(res.envelope.message, item.label).toContain(
        item.expectedSubstring,
      );
      expect(readFileSync(join(wiki, "wiki/areas/example.md"), "utf8")).toBe(
        exampleAreaNote,
      );
    }

    const wikiPlanted = makeRecordIdWiki();
    const planned = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wikiPlanted,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    const fp = planEntryFrom(planned.envelope.result.data).planFingerprint;

    writeFileSync(join(wikiPlanted, "wiki/areas/other.md"), holderNote, "utf8");
    const refusedApply = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wikiPlanted,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp,
    ]);
    expect(refusedApply.kind).toBe("envelope");
    if (refusedApply.kind !== "envelope") return;
    expect(refusedApply.exitCode, refusedApply.envelope.message).toBe(3);
    expect(refusedApply.envelope.message).toContain("record-id-plan-changed");
    expect(refusedApply.envelope.message).toContain("record-id-held");

    const positiveWiki = makeRecordIdWiki();
    const positivePlan = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      positiveWiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(positivePlan.kind).toBe("envelope");
    if (positivePlan.kind !== "envelope") return;
    const positiveFp = planEntryFrom(
      positivePlan.envelope.result.data,
    ).planFingerprint;
    const positiveApply = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      positiveWiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      positiveFp,
    ]);
    expect(positiveApply.kind).toBe("envelope");
    if (positiveApply.kind !== "envelope") return;
    expect(positiveApply.exitCode, positiveApply.envelope.message).toBe(0);
    expect(
      (
        await checkRecordId({
          wikiRoot: positiveWiki,
          recordId: "area_example",
        })
      ).kind,
    ).toBe("held");
  });

  test("AC-04: refuses family-free holder without a family header at plan and when planted between plan and apply", async () => {
    const cli = makeRecordIdCli();
    const spellingCases: readonly {
      readonly label: string;
      readonly recordIdLine: string;
    }[] = [
      { label: "canonical", recordIdLine: "record_id: area_example" },
      { label: "quoted-key", recordIdLine: '"record_id": area_example' },
      {
        label: "trailing-comment",
        recordIdLine: "record_id: area_example # held",
      },
    ];
    for (const item of spellingCases) {
      const holder = familyFreeHolderWithoutFamily.replace(
        "record_id: area_example",
        item.recordIdLine,
      );
      const wiki = makeRecordIdWiki({
        "wiki/areas/example.md": exampleAreaNote,
        "wiki/free/outside.md": holder,
      });
      const planned = await cli.inProcess([
        "note",
        "record-id",
        "plan",
        "--wiki",
        wiki,
        "--note",
        "wiki/areas/example.md",
      ]);
      expect(planned.kind, item.label).toBe("envelope");
      if (planned.kind !== "envelope") continue;
      expect(
        planned.exitCode,
        `${item.label}: ${planned.envelope.message}`,
      ).toBe(3);
      expect(planned.envelope.message, item.label).toContain("record-id-held");
      expect(planned.envelope.message, item.label).toContain(
        "wiki/free/outside.md",
      );
      expect(readFileSync(join(wiki, "wiki/areas/example.md"), "utf8")).toBe(
        exampleAreaNote,
      );
    }

    const wikiPlanted = makeRecordIdWiki();
    const planBefore = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wikiPlanted,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(planBefore.kind).toBe("envelope");
    if (planBefore.kind !== "envelope") return;
    const fp = planEntryFrom(planBefore.envelope.result.data).planFingerprint;

    mkdirSync(join(wikiPlanted, "wiki/free"), { recursive: true });
    writeFileSync(
      join(wikiPlanted, "wiki/free/outside.md"),
      familyFreeHolderWithoutFamily,
      "utf8",
    );
    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wikiPlanted,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.message).toContain("record-id-plan-changed");
    expect(applied.envelope.message).toContain("record-id-held");
    expect(applied.envelope.message).toContain("wiki/free/outside.md");
    expect(
      readFileSync(join(wikiPlanted, "wiki/areas/example.md"), "utf8"),
    ).toBe(exampleAreaNote);
  });

  test("AC-04: filedRecords omits a family-free holder without a family header, and removing it lets plan and apply succeed", async () => {
    const cli = makeRecordIdCli();
    const wiki = makeRecordIdWiki({
      "wiki/areas/example.md": exampleAreaNote,
      "wiki/free/outside.md": familyFreeHolderWithoutFamily,
    });
    const listed = await filedRecords(
      obsidianNoteSurface({ wikiRoot: wiki, families: ["area", "project"] }),
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.filed.records.has("area_example")).toBe(false);
    expect(resolveFiledRecord(listed.filed, "area_example")).toEqual({
      kind: "none",
    });

    rmSync(join(wiki, "wiki/free/outside.md"));
    const planned = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const fp = planEntryFrom(planned.envelope.result.data).planFingerprint;

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(readFileSync(join(wiki, "wiki/areas/example.md"), "utf8")).toBe(
      exampleAreaNoteWithRecordId,
    );
  });

  test("AC-16: refuses record-id-lost for paired, lone start, or lone end markers outside code fences; ignores fenced markers; positive control plans", async () => {
    const cli = makeRecordIdCli();
    const retitledBase = exampleAreaNote.replace(
      'title: "Example"',
      'title: "Changed Title"',
    );
    const markerCases: readonly {
      readonly label: string;
      readonly bodyAppend: string;
    }[] = [
      {
        label: "paired-markers",
        bodyAppend:
          "\n## Relationship\n\n<!-- BEGIN:agent-wiki-core-block Brief -->\nLine.\n<!-- END:agent-wiki-core-block Brief -->\n",
      },
      {
        label: "lone-start",
        bodyAppend: "\n<!-- BEGIN:agent-wiki-core-block Brief -->\n",
      },
      {
        label: "lone-end",
        bodyAppend: "\n<!-- END:agent-wiki-core-block Brief -->\n",
      },
    ];

    for (const item of markerCases) {
      const content = `${retitledBase}${item.bodyAppend}`;
      const wiki = makeRecordIdWiki({ "wiki/areas/example.md": content });
      const res = await cli.inProcess([
        "note",
        "record-id",
        "plan",
        "--wiki",
        wiki,
        "--note",
        "wiki/areas/example.md",
      ]);
      expect(res.kind, item.label).toBe("envelope");
      if (res.kind !== "envelope") continue;
      expect(res.exitCode, `${item.label}: ${res.envelope.message}`).toBe(3);
      expect(res.envelope.message, item.label).toContain("record-id-lost");
      expect(res.envelope.message, item.label).toContain(
        "no route derives a new ID for this note",
      );
      expect(res.envelope.message, item.label).toContain(
        "git log --follow -p -S 'record_id:' -- 'wiki/areas/example.md'",
      );
      expect(res.envelope.message, item.label).toContain("Obsidian");
      expect(res.envelope.message, item.label).toContain("copied marker lines");
      expect(readFileSync(join(wiki, "wiki/areas/example.md"), "utf8")).toBe(
        content,
      );
    }

    const fencedContent = `${retitledBase}\n\`\`\`markdown\n<!-- BEGIN:agent-wiki-core-block Brief -->\n<!-- END:agent-wiki-core-block Brief -->\n\`\`\`\n`;
    const wikiFenced = makeRecordIdWiki({
      "wiki/areas/example.md": fencedContent,
    });
    const fencedRes = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wikiFenced,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(fencedRes.kind).toBe("envelope");
    if (fencedRes.kind !== "envelope") return;
    expect(fencedRes.exitCode, fencedRes.envelope.message).toBe(0);
    expect(planEntryFrom(fencedRes.envelope.result.data).recordId).toBe(
      "area_changed_title",
    );

    const cleanWiki = makeRecordIdWiki({
      "wiki/areas/example.md": retitledBase,
    });
    const cleanRes = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      cleanWiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(cleanRes.kind).toBe("envelope");
    if (cleanRes.kind !== "envelope") return;
    expect(cleanRes.exitCode, cleanRes.envelope.message).toBe(0);
    expect(planEntryFrom(cleanRes.envelope.result.data).recordId).toBe(
      "area_changed_title",
    );
  });
});
