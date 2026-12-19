import { describe, expect, test } from "bun:test";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { filedRecords } from "../src/shared/record-resolution.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { writeEditFile } from "./support/note-edit-cli.ts";
import {
  exampleAreaNote,
  exampleAreaNoteWithRecordId,
  makeRecordIdCli,
  makeRecordIdWiki,
  readDataStatus,
  readSinglePlanEntry as planEntryFrom,
  sha256Of,
} from "./support/note-record-id.ts";

function planExample(
  cli: ReturnType<typeof makeRecordIdCli>,
  wiki: string,
  notePath = "wiki/areas/example.md",
) {
  return cli.inProcess([
    "note",
    "record-id",
    "plan",
    "--wiki",
    wiki,
    "--note",
    notePath,
  ]);
}

describe("AC-01: single-note plan, apply, idempotency, family check, and note edit immutability", () => {
  test("plans, applies, is idempotent with rename spy 0, passes family check, and resolves through filedRecords", async () => {
    const wiki = makeRecordIdWiki();
    const stateHome = newStateHome();
    let renameCalls = 0;
    const cli = makeRecordIdCli({
      stateHome,
      fileSeam: {
        rename(from, to) {
          renameCalls += 1;
          renameSync(from, to);
        },
      },
    });

    const planned = await planExample(cli, wiki);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const entry = planEntryFrom(planned.envelope.result.data);
    expect(entry).toEqual({
      planFingerprint: entry.planFingerprint,
      note: "wiki/areas/example.md",
      family: "area",
      recordId: "area_example",
      baseFingerprint: sha256Of(exampleAreaNote),
      afterFingerprint: sha256Of(exampleAreaNoteWithRecordId),
    });

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      entry.planFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(renameCalls).toBe(1);
    expect(readFileSync(join(wiki, "wiki/areas/example.md"), "utf8")).toBe(
      exampleAreaNoteWithRecordId,
    );

    const secondApply = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      entry.planFingerprint,
    ]);
    expect(secondApply.kind).toBe("envelope");
    if (secondApply.kind !== "envelope") return;
    expect(secondApply.exitCode, secondApply.envelope.message).toBe(0);
    expect(readDataStatus(secondApply.envelope.result.data)).toBe("complete");
    expect(renameCalls).toBe(1);

    const secondPlan = await planExample(cli, wiki);
    expect(secondPlan.kind).toBe("envelope");
    if (secondPlan.kind !== "envelope") return;
    expect(secondPlan.exitCode, secondPlan.envelope.message).toBe(0);
    expect(readDataStatus(secondPlan.envelope.result.data)).toBe("complete");

    const familyCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") return;
    expect(familyCheck.exitCode, familyCheck.envelope.message).toBe(0);
    const familyData = familyCheck.envelope.result.data;
    expect(
      familyData !== null &&
        typeof familyData === "object" &&
        !Array.isArray(familyData)
        ? Reflect.get(familyData, "findings")
        : null,
    ).toEqual([]);

    const listed = await filedRecords(
      obsidianNoteSurface({ wikiRoot: wiki, families: ["area", "project"] }),
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.filed.records.get("area_example")?.location.label).toBe(
        "wiki/areas/example.md",
      );
    }
  });

  test("keeps note edit refusing record_id before and after apply, and refuses wrong fingerprint with no rename", async () => {
    const wiki = makeRecordIdWiki();
    let renameCalls = 0;
    const cli = makeRecordIdCli({
      fileSeam: {
        rename(from, to) {
          renameCalls += 1;
          renameSync(from, to);
        },
      },
    });
    const recordIdEditFile = writeEditFile({
      headerWrites: [{ name: "record_id", value: "area_example" }],
    });

    const editBefore = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--edit-file",
      recordIdEditFile,
    ]);
    expect(editBefore.kind).toBe("envelope");
    if (editBefore.kind !== "envelope") return;
    expect(editBefore.exitCode, editBefore.envelope.message).toBe(3);
    expect(editBefore.envelope.message).toContain("identity field");

    const planned = await planExample(cli, wiki);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    const entry = planEntryFrom(planned.envelope.result.data);

    const badApply = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      "0".repeat(64),
    ]);
    expect(badApply.kind).toBe("envelope");
    if (badApply.kind !== "envelope") return;
    expect(badApply.exitCode, badApply.envelope.message).toBe(3);
    expect(badApply.envelope.message).toContain("record-id-plan-changed");
    expect(renameCalls).toBe(0);

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      entry.planFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const editAfter = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--edit-file",
      recordIdEditFile,
    ]);
    expect(editAfter.kind).toBe("envelope");
    if (editAfter.kind !== "envelope") return;
    expect(editAfter.exitCode, editAfter.envelope.message).toBe(3);
    expect(editAfter.envelope.message).toContain("identity field");
  });

  test("refuses record-id-plan-changed with no rename when one byte changes between plan and apply", async () => {
    const wiki = makeRecordIdWiki();
    let renameCalls = 0;
    const cli = makeRecordIdCli({
      fileSeam: {
        rename(from, to) {
          renameCalls += 1;
          renameSync(from, to);
        },
      },
    });
    const planned = await planExample(cli, wiki);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    const entry = planEntryFrom(planned.envelope.result.data);

    writeFileSync(
      join(wiki, "wiki/areas/example.md"),
      `${exampleAreaNote}Extra byte.\n`,
      "utf8",
    );
    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      entry.planFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.message).toContain("record-id-plan-changed");
    expect(renameCalls).toBe(0);
  });
});

describe("AC-02: existing ID, blank record_id, nested placement, and invalid header", () => {
  test("reports complete for existing ID even after title change, and refuses blank, malformed, or duplicate record_id", async () => {
    const cli = makeRecordIdCli();
    const retitledHolder = exampleAreaNoteWithRecordId.replace(
      'title: "Example"',
      'title: "Renamed Example"',
    );
    const wikiHolder = makeRecordIdWiki({
      "wiki/areas/example.md": retitledHolder,
    });
    const holderPlan = await planExample(cli, wikiHolder);
    expect(holderPlan.kind).toBe("envelope");
    if (holderPlan.kind !== "envelope") return;
    expect(holderPlan.exitCode, holderPlan.envelope.message).toBe(0);
    expect(readDataStatus(holderPlan.envelope.result.data)).toBe("complete");

    for (const blankLine of [
      "record_id:",
      'record_id: ""',
      "record_id: ~",
    ] as const) {
      const blankNote = exampleAreaNote.replace(
        "status: active",
        `${blankLine}\nstatus: active`,
      );
      const wiki = makeRecordIdWiki({ "wiki/areas/example.md": blankNote });
      const res = await planExample(cli, wiki);
      expect(res.kind, blankLine).toBe("envelope");
      if (res.kind !== "envelope") continue;
      expect(res.exitCode, `${blankLine}: ${res.envelope.message}`).toBe(3);
      expect(res.envelope.message, blankLine).toContain(
        "record-id-not-assignable",
      );
      expect(res.envelope.message, blankLine).toContain("blank record_id");
    }

    for (const unclearCase of [
      { label: "malformed", lines: "record_id: area-example" },
      {
        label: "duplicate",
        lines: "record_id: area_one\nrecord_id: area_two",
      },
    ] as const) {
      const unclearNote = exampleAreaNote.replace(
        "status: active",
        `${unclearCase.lines}\nstatus: active`,
      );
      const wiki = makeRecordIdWiki({ "wiki/areas/example.md": unclearNote });
      const res = await planExample(cli, wiki);
      expect(res.kind, unclearCase.label).toBe("envelope");
      if (res.kind !== "envelope") continue;
      expect(
        res.exitCode,
        `${unclearCase.label}: ${res.envelope.message}`,
      ).toBe(3);
      expect(res.envelope.message, unclearCase.label).toContain(
        "record-id-not-assignable",
      );
      expect(res.envelope.message, unclearCase.label).toContain(
        "malformed record_id",
      );
      expect(
        readFileSync(join(wiki, "wiki/areas/example.md"), "utf8"),
        unclearCase.label,
      ).toBe(unclearNote);
    }
  });

  test("refuses nested placement and invalid header, and plans positive controls", async () => {
    const cli = makeRecordIdCli();
    const wikiNested = makeRecordIdWiki({
      "wiki/areas/sub/example.md": exampleAreaNote,
    });
    const nestedRes = await planExample(
      cli,
      wikiNested,
      "wiki/areas/sub/example.md",
    );
    expect(nestedRes.kind).toBe("envelope");
    if (nestedRes.kind !== "envelope") return;
    expect(nestedRes.exitCode, nestedRes.envelope.message).toBe(3);
    expect(nestedRes.envelope.message).toContain("record-id-not-assignable");
    expect(nestedRes.envelope.message).toContain("nested");

    const wikiInvalid = makeRecordIdWiki({
      "wiki/areas/example.md": "---\nfamily: [unterminated\n---\n\n# Example\n",
    });
    const invalidRes = await planExample(cli, wikiInvalid);
    expect(invalidRes.kind).toBe("envelope");
    if (invalidRes.kind !== "envelope") return;
    expect(invalidRes.exitCode, invalidRes.envelope.message).toBe(3);
    expect(invalidRes.envelope.message).toContain("record-id-not-assignable");
    expect(invalidRes.envelope.message).toContain("invalid header");

    const positiveWiki = makeRecordIdWiki({
      "wiki/areas/example.md": exampleAreaNote,
    });
    const positiveRes = await planExample(cli, positiveWiki);
    expect(positiveRes.kind).toBe("envelope");
    if (positiveRes.kind !== "envelope") return;
    expect(positiveRes.exitCode, positiveRes.envelope.message).toBe(0);
    expect(planEntryFrom(positiveRes.envelope.result.data).recordId).toBe(
      "area_example",
    );
  });
});

describe("AC-03: title derivation, header priority, family mismatch, and missing header", () => {
  test("refuses no derivable ID, family mismatch, and no header; header title beats heading; positive controls plan", async () => {
    const cli = makeRecordIdCli();
    const noDerivableCases: readonly {
      readonly label: string;
      readonly content: string;
    }[] = [
      {
        label: "no-title-no-heading",
        content:
          '---\nfamily: area\nsummary: "No title."\ncreated: "2026-10-01"\ntags: [example-wiki]\nstatus: active\n---\n\n## Overview\n\nBody.\n',
      },
      {
        label: "punctuation-only",
        content:
          '---\nfamily: area\ntitle: "!!! ---"\nsummary: "Punct."\ncreated: "2026-10-01"\ntags: [example-wiki]\nstatus: active\n---\n\n## Overview\n',
      },
      {
        label: "non-latin-only",
        content:
          '---\nfamily: area\ntitle: "家族"\nsummary: "CJK."\ncreated: "2026-10-01"\ntags: [example-wiki]\nstatus: active\n---\n\n## Overview\n',
      },
    ];
    for (const item of noDerivableCases) {
      const wiki = makeRecordIdWiki({ "wiki/areas/example.md": item.content });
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
      expect(res.envelope.message, item.label).toContain(
        "record-id-not-assignable",
      );
      expect(res.envelope.message, item.label).toContain("no derivable ID");
    }

    const headerWinsNote = exampleAreaNote.replace(
      "## Overview",
      "# Different Heading\n\n## Overview",
    );
    const wikiHeaderWins = makeRecordIdWiki({
      "wiki/areas/example.md": headerWinsNote,
    });
    const headerWins = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wikiHeaderWins,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(headerWins.kind).toBe("envelope");
    if (headerWins.kind !== "envelope") return;
    expect(headerWins.exitCode, headerWins.envelope.message).toBe(0);
    expect(planEntryFrom(headerWins.envelope.result.data).recordId).toBe(
      "area_example",
    );

    const headingFallbackNote = exampleAreaNote
      .replace('title: "Example"\n', "")
      .replace("## Overview", "# Heading Title\n\n## Overview");
    const wikiHeading = makeRecordIdWiki({
      "wiki/areas/example.md": headingFallbackNote,
    });
    const headingRes = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wikiHeading,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(headingRes.kind).toBe("envelope");
    if (headingRes.kind !== "envelope") return;
    expect(headingRes.exitCode, headingRes.envelope.message).toBe(0);
    expect(planEntryFrom(headingRes.envelope.result.data).recordId).toBe(
      "area_heading_title",
    );

    const mismatchWiki = makeRecordIdWiki({
      "wiki/areas/example.md": exampleAreaNote.replace(
        "family: area",
        "family: project",
      ),
    });
    const mismatchRes = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      mismatchWiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(mismatchRes.kind).toBe("envelope");
    if (mismatchRes.kind !== "envelope") return;
    expect(mismatchRes.exitCode, mismatchRes.envelope.message).toBe(3);
    expect(mismatchRes.envelope.message).toContain("record-id-not-assignable");
    expect(mismatchRes.envelope.message).toContain("mismatch");

    const noHeaderWiki = makeRecordIdWiki({
      "wiki/areas/example.md": "# Example\n\nPlain body.\n",
    });
    const noHeaderRes = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      noHeaderWiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(noHeaderRes.kind).toBe("envelope");
    if (noHeaderRes.kind !== "envelope") return;
    expect(noHeaderRes.exitCode, noHeaderRes.envelope.message).toBe(3);
    expect(noHeaderRes.envelope.message).toContain("record-id-not-assignable");
    expect(noHeaderRes.envelope.message).toContain("no header");
  });
});
