import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { noteEditNoteLimitBytes } from "../src/note/edit/note.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  exampleAreaNote,
  exampleAreaNoteWithRecordId,
  makeRecordIdCli,
  makeRecordIdWiki,
  noteWith,
  readDataStatus,
  readPlanEntries,
  sha256Of,
} from "./support/note-record-id.ts";

function snapshotTree(root: string): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  const walk = (dir: string, prefix: string): void => {
    for (const name of readdirSync(dir).toSorted()) {
      const fullPath = join(dir, name);
      const rel = prefix === "" ? name : `${prefix}/${name}`;
      if (statSync(fullPath).isDirectory()) {
        result[`dir:${rel}`] = "dir";
        walk(fullPath, rel);
      } else {
        result[`file:${rel}`] = sha256Of(readFileSync(fullPath));
      }
    }
  };
  walk(root, "");
  return result;
}

function planWholeWiki(cli: ReturnType<typeof makeRecordIdCli>, wiki: string) {
  return cli.inProcess(["note", "record-id", "plan", "--wiki", wiki]);
}

describe("AC-08: whole-wiki plan scope, read-only tree snapshot, and rerun", () => {
  test("lists only direct family-folder targets, leaves whole tree and state folder untouched, and reruns complete", async () => {
    const areaBeta = noteWith({ family: "area", title: "Beta" });
    const areaBetaAfter = noteWith({
      family: "area",
      title: "Beta",
      recordId: "area_beta",
    });
    const projectGamma = noteWith({ family: "project", title: "Gamma" });
    const projectGammaAfter = noteWith({
      family: "project",
      title: "Gamma",
      recordId: "project_gamma",
    });
    const wiki = makeRecordIdWiki({
      "wiki/areas/example.md": exampleAreaNote,
      "wiki/areas/beta.md": areaBeta,
      "wiki/areas/existing.md": noteWith({
        family: "area",
        title: "Existing",
        recordId: "area_existing",
      }),
      "wiki/areas/sub/nested.md": noteWith({ family: "area", title: "Nested" }),
      "wiki/projects/gamma.md": projectGamma,
      "wiki/inbox/waiting.md": "# Inbox item\n\nWaiting to be filed.\n",
      "wiki/free/notes.md":
        '---\ntitle: "Free Note"\nsummary: "Family-free."\ncreated: "2026-10-01"\ntags: [example-wiki]\n---\n\n## Notes\n\n- None.\n',
    });
    writeFileSync(join(wiki, ".dotfile"), "keep-me\n", "utf8");
    const stateHome = newStateHome();
    const cli = makeRecordIdCli({ stateHome });
    const wikiBefore = snapshotTree(wiki);
    const stateBefore = snapshotTree(stateHome);

    const planned = await planWholeWiki(cli, wiki);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    expect(readDataStatus(planned.envelope.result.data)).toBe("planned");
    expect(snapshotTree(wiki)).toEqual(wikiBefore);
    expect(snapshotTree(stateHome)).toEqual(stateBefore);

    const parsed = readPlanEntries(planned.envelope.result.data);
    expect(parsed.entries).toEqual([
      {
        note: "wiki/areas/beta.md",
        family: "area",
        recordId: "area_beta",
        baseFingerprint: sha256Of(areaBeta),
        afterFingerprint: sha256Of(areaBetaAfter),
      },
      {
        note: "wiki/areas/example.md",
        family: "area",
        recordId: "area_example",
        baseFingerprint: sha256Of(exampleAreaNote),
        afterFingerprint: sha256Of(exampleAreaNoteWithRecordId),
      },
      {
        note: "wiki/projects/gamma.md",
        family: "project",
        recordId: "project_gamma",
        baseFingerprint: sha256Of(projectGamma),
        afterFingerprint: sha256Of(projectGammaAfter),
      },
    ]);

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--plan-fingerprint",
      parsed.planFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const rerunComplete = await planWholeWiki(cli, wiki);
    expect(rerunComplete.kind).toBe("envelope");
    if (rerunComplete.kind !== "envelope") return;
    expect(rerunComplete.exitCode, rerunComplete.envelope.message).toBe(0);
    expect(readDataStatus(rerunComplete.envelope.result.data)).toBe("complete");

    writeFileSync(join(wiki, "wiki/areas/beta.md"), areaBeta, "utf8");
    const rerunRestored = await planWholeWiki(cli, wiki);
    expect(rerunRestored.kind).toBe("envelope");
    if (rerunRestored.kind !== "envelope") return;
    expect(rerunRestored.exitCode, rerunRestored.envelope.message).toBe(0);
    expect(readPlanEntries(rerunRestored.envelope.result.data).entries).toEqual(
      [
        {
          note: "wiki/areas/beta.md",
          family: "area",
          recordId: "area_beta",
          baseFingerprint: sha256Of(areaBeta),
          afterFingerprint: sha256Of(areaBetaAfter),
        },
      ],
    );
  });
});

describe("AC-09, AC-12, C17, C18: whole-wiki plan refusals and reservation", () => {
  test("AC-12: grants first in path order and refuses second naming first as reserved; retitling lets both plan", async () => {
    const wiki = makeRecordIdWiki({
      "wiki/areas/a-first.md": noteWith({ family: "area", title: "Alpha" }),
      "wiki/areas/b-second.md": noteWith({ family: "area", title: "Alpha" }),
    });
    const cli = makeRecordIdCli();

    const refused = await planWholeWiki(cli, wiki);
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    expect(refused.exitCode, refused.envelope.message).toBe(3);
    expect(refused.envelope.message).toContain(
      "wiki/areas/b-second.md [record-id-held]:",
    );
    expect(refused.envelope.message).toContain("wiki/areas/a-first.md");
    expect(refused.envelope.message).toContain("reserved");
    expect(refused.envelope.message).not.toContain(
      "wiki/areas/a-first.md [record-id-held]",
    );

    writeFileSync(
      join(wiki, "wiki/areas/b-second.md"),
      noteWith({ family: "area", title: "Beta" }),
      "utf8",
    );
    const positive = await planWholeWiki(cli, wiki);
    expect(positive.kind).toBe("envelope");
    if (positive.kind !== "envelope") return;
    expect(positive.exitCode, positive.envelope.message).toBe(0);
    expect(
      readPlanEntries(positive.envelope.result.data).entries.map(
        (item) => item.recordId,
      ),
    ).toEqual(["area_alpha", "area_beta"]);
  });

  test("AC-09: each refusal cause alone refuses whole plan with positive control", async () => {
    const cli = makeRecordIdCli();
    const cases: readonly {
      readonly label: string;
      readonly notes: Readonly<Record<string, string>>;
      readonly expectedNote: string;
      readonly expectedCode: string;
      readonly expectedCause: string;
      readonly fix: (wiki: string) => void;
    }[] = [
      {
        label: "held by another note",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/holder.md": noteWith({
            family: "area",
            title: "Other",
            recordId: "area_example",
          }),
        },
        expectedNote: "wiki/areas/example.md",
        expectedCode: "record-id-held",
        expectedCause: "wiki/areas/holder.md",
        fix: (w) =>
          writeFileSync(
            join(w, "wiki/areas/holder.md"),
            noteWith({
              family: "area",
              title: "Other",
              recordId: "area_other",
            }),
            "utf8",
          ),
      },
      {
        label: "shared by multiple holders",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/h1.md": noteWith({
            family: "area",
            title: "One",
            recordId: "area_example",
          }),
          "wiki/areas/h2.md": noteWith({
            family: "area",
            title: "Two",
            recordId: "area_example",
          }),
        },
        expectedNote: "wiki/areas/example.md",
        expectedCode: "record-id-held",
        expectedCause: "shared",
        fix: (w) => {
          writeFileSync(
            join(w, "wiki/areas/h1.md"),
            noteWith({ family: "area", title: "One", recordId: "area_one" }),
            "utf8",
          );
          writeFileSync(
            join(w, "wiki/areas/h2.md"),
            noteWith({ family: "area", title: "Two", recordId: "area_two" }),
            "utf8",
          );
        },
      },
      {
        label: "blocked by unclear note",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/free/unclear.md":
            '---\ntitle: "Unclear"\nrecord_id: area_example\nrecord_id: area_other\n---\n',
        },
        expectedNote: "wiki/areas/example.md",
        expectedCode: "record-id-held",
        expectedCause: "wiki/free/unclear.md",
        fix: (w) =>
          writeFileSync(
            join(w, "wiki/free/unclear.md"),
            '---\ntitle: "Clear"\nrecord_id: area_other\n---\n',
            "utf8",
          ),
      },
      {
        label: "no derived ID",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/untitled.md":
            '---\nfamily: area\nsummary: "No title."\ncreated: "2026-10-01"\ntags: [example-wiki]\nstatus: active\n---\n\n## Overview\n\n- No heading.\n',
        },
        expectedNote: "wiki/areas/untitled.md",
        expectedCode: "record-id-not-assignable",
        expectedCause: "no derivable ID",
        fix: (w) =>
          writeFileSync(
            join(w, "wiki/areas/untitled.md"),
            noteWith({ family: "area", title: "Titled" }),
            "utf8",
          ),
      },
      {
        label: "invalid header",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/broken.md": "---\ntitle: [unclosed\n---\n\n# Broken\n",
        },
        expectedNote: "wiki/areas/broken.md",
        expectedCode: "record-id-not-assignable",
        expectedCause: "invalid header",
        fix: (w) =>
          writeFileSync(
            join(w, "wiki/areas/broken.md"),
            noteWith({ family: "area", title: "Fixed" }),
            "utf8",
          ),
      },
      {
        label: "blank record_id",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/blank.md": noteWith({
            family: "area",
            title: "Blank",
            recordId: "",
          }),
        },
        expectedNote: "wiki/areas/blank.md",
        expectedCode: "record-id-not-assignable",
        expectedCause: "blank record_id",
        fix: (w) =>
          writeFileSync(
            join(w, "wiki/areas/blank.md"),
            noteWith({ family: "area", title: "Blank" }),
            "utf8",
          ),
      },
      {
        label: "lost record ID (AC-16)",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/lost.md": noteWith({
            family: "area",
            title: "Lost",
            extraBody:
              "<!-- BEGIN:agent-wiki-core-block Brief -->\nLine.\n<!-- END:agent-wiki-core-block Brief -->",
          }),
        },
        expectedNote: "wiki/areas/lost.md",
        expectedCode: "record-id-lost",
        expectedCause: "agent-wiki-core-block",
        fix: (w) =>
          writeFileSync(
            join(w, "wiki/areas/lost.md"),
            noteWith({ family: "area", title: "Lost" }),
            "utf8",
          ),
      },
      {
        label: "target over byte cap",
        notes: {
          "wiki/areas/example.md": exampleAreaNote,
          "wiki/areas/huge.md": `${noteWith({ family: "area", title: "Huge" })}${"a".repeat(noteEditNoteLimitBytes + 64)}\n`,
        },
        expectedNote: "wiki/areas/huge.md",
        expectedCode: "record-id-not-assignable",
        expectedCause: String(noteEditNoteLimitBytes),
        fix: (w) =>
          writeFileSync(
            join(w, "wiki/areas/huge.md"),
            noteWith({ family: "area", title: "Huge" }),
            "utf8",
          ),
      },
    ];

    for (const item of cases) {
      const wiki = makeRecordIdWiki(item.notes);
      const res = await planWholeWiki(cli, wiki);
      expect(res.kind, item.label).toBe("envelope");
      if (res.kind !== "envelope") continue;
      expect(res.exitCode, `${item.label}: ${res.envelope.message}`).toBe(3);
      expect(res.envelope.message, item.label).toContain(
        `${item.expectedNote} [${item.expectedCode}]:`,
      );
      expect(res.envelope.message, item.label).toContain(item.expectedCause);

      item.fix(wiki);
      const fixed = await planWholeWiki(cli, wiki);
      expect(fixed.kind, `${item.label} positive`).toBe("envelope");
      if (fixed.kind !== "envelope") continue;
      expect(
        fixed.exitCode,
        `${item.label} positive: ${fixed.envelope.message}`,
      ).toBe(0);
      expect(readDataStatus(fixed.envelope.result.data), item.label).toBe(
        "planned",
      );
    }
  });
});
