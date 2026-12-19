import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkRecordId } from "agent-wiki-core/note-name";
import {
  exampleAreaNote,
  exampleAreaNoteWithRecordId,
  makeRecordIdCli,
  makeRecordIdWiki,
  readSinglePlanEntry as planEntryFrom,
} from "./support/note-record-id.ts";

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
        "git log --follow -p -S 'record_id:' -- wiki/areas/example.md",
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
