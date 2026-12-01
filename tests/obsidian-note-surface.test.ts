import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { noteSurfaceConformance } from "agent-wiki-core/note-surface-kit";
import type { NoteSurfaceConformanceSubject } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import {
  createObsidianNoteSurface,
  obsidianWriteFaultPoints,
} from "../src/note-surface/obsidian.ts";
import type { ObsidianWriteStage } from "../src/note-surface/obsidian.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { collectFilesRecursively } from "./support/files.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { runNoteCheck } from "./support/note-check.ts";
import {
  currentUtcDay,
  independentSha256Seal,
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";
import { root } from "./support/wiki.ts";

const calloutFixturePath = join(
  root,
  "tests/fixtures/obsidian-callout-note.md",
);

function noteWithSection(
  recordId: string,
  sectionHeading: string,
  sectionBody: string,
  title = "Ada Example",
): string {
  const base = personNote(recordId, title).trimEnd();
  if (sectionBody === "") {
    return `${base}\n\n## ${sectionHeading}\n`;
  }
  return `${base}\n\n## ${sectionHeading}\n\n${sectionBody}\n`;
}

function conformanceSubjectForObsidian(): NoteSurfaceConformanceSubject {
  return {
    create() {
      const noteRelativePath = "wiki/people/ada-example.md";
      const wiki = ingestionWiki({
        notes: {
          [noteRelativePath]: noteWithSection(
            "person_ada_example",
            "Fixture blocks",
            "### 2027-02 February\nKept native block.",
          ),
        },
      });
      const noteFullPath = join(wiki, noteRelativePath);
      let armedFault: ObsidianWriteStage | null = null;
      const surface = createObsidianNoteSurface(
        { wikiRoot: wiki, families: ["person"] },
        {
          shouldFailAt(stage) {
            if (armedFault !== stage) return false;
            armedFault = null;
            return true;
          },
        },
      );
      return {
        surface,
        recordId: "person_ada_example",
        section: "Fixture blocks",
        expectedRecords: [{ recordId: "person_ada_example", family: "person" }],
        editExternally() {
          const existing = readFileSync(noteFullPath, "utf8");
          writeFileSync(noteFullPath, `${existing}\nExternal note edit.\n`);
        },
        nativeBytesOf(_recordId, _section, key) {
          const text = readFileSync(noteFullPath, "utf8");
          const heading = `### ${key}`;
          const start = text.indexOf(heading);
          if (start === -1) return null;
          const after = text.slice(start);
          const nextBreak = after.indexOf("\n\n");
          return nextBreak === -1 ? after.trimEnd() : after.slice(0, nextBreak);
        },
        faultPoints: obsidianWriteFaultPoints,
        armFaultPoint(faultPoint) {
          const matched = obsidianWriteFaultPoints.find(
            (candidate) => candidate === faultPoint,
          );
          if (matched !== undefined) {
            armedFault = matched;
          }
        },
      };
    },
  };
}

describe("spec Z check 1: obsidianNoteSurface public surface, conformance kit, import boundary and compare-before-rename", () => {
  test("public-surface.json lists obsidianNoteSurface on ./notes and profile matches spec Z", () => {
    const recorded = parseJsonRecord(
      readFileSync(join(root, "public-surface.json"), "utf8"),
      "public-surface.json",
    );
    const exportsMap = readObject(
      recorded["exports"],
      "public-surface.json.exports",
      (record) => record,
    );
    const notesExports = readObject(
      exportsMap["./notes"],
      "public-surface.json.exports[./notes]",
      (record) => record,
    );
    expect(notesExports["obsidianNoteSurface"]).toBe("value");

    const wiki = ingestionWiki();
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    expect(surface.profile).toEqual({
      surface: "obsidian",
      notes: "files",
      publication: "atomic-file",
      folding: "default",
      highestLevel: "high",
      history: "git",
    });
  });

  test("conformance kit reports zero findings for obsidianNoteSurface over a temporary wiki", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectForObsidian(),
    );
    expect(findings).toEqual([]);
  });

  test("import scan finds no item-store or bun:sqlite import in the Obsidian adapter", () => {
    const adapterFolder = join(root, "src/note-surface");
    const adapterFiles = collectFilesRecursively(adapterFolder).filter((name) =>
      name.endsWith(".ts"),
    );
    expect(adapterFiles.length).toBeGreaterThan(0);
    for (const relativePath of adapterFiles) {
      const source = readFileSync(join(adapterFolder, relativePath), "utf8");
      expect(source).not.toMatch(/item-store/);
      expect(source).not.toMatch(/bun:sqlite/);
    }
  });

  test("publish never calls checkpoint, removes a leftover temporary file on the next write, and refuses a put whose key and heading disagree", async () => {
    const noteRelativePath = "wiki/people/ada-example.md";
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    let armedFault: ObsidianWriteStage | null = "after-temp-file";
    const surface = createObsidianNoteSurface(
      { wikiRoot: wiki, families: ["person"] },
      {
        shouldFailAt(stage) {
          if (armedFault !== stage) return false;
          armedFault = null;
          return true;
        },
      },
    );

    const readBefore = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readBefore.kind).toBe("read");
    if (readBefore.kind !== "read") return;

    const mismatched = surface.prepare({
      base: readBefore.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "2027-03 March",
            plain: "### 2027-04 April · Wrong key\nBody.",
            appearance: { kind: "draft" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "mismatch-key",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(mismatched.kind).toBe("refused");
    if (mismatched.kind === "refused") {
      expect(mismatched.fault.kind).toBe("invalid-edit");
    }

    const prepared = surface.prepare({
      base: readBefore.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "2027-03 March",
            plain: "### 2027-03 March · draft, closes 1 Apr\nDraft body.",
            appearance: { kind: "draft" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "leftover-temp",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    let checkpointCalls = 0;
    const first = await surface.publish(prepared.prepared, {
      operationId: "op-1",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => {
        checkpointCalls += 1;
        return Promise.resolve();
      },
    });
    expect(first.kind).toBe("unconfirmed");
    expect(checkpointCalls).toBe(0);

    const peopleDir = join(wiki, "wiki/people");
    const filesAfterFault = readdirSync(peopleDir);
    expect(filesAfterFault.some((name) => name.endsWith(".tmp"))).toBe(true);

    const second = await surface.publish(prepared.prepared, {
      operationId: "op-2",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => {
        checkpointCalls += 1;
        return Promise.resolve();
      },
    });
    expect(second.kind).toBe("written");
    expect(checkpointCalls).toBe(0);
    if (second.kind === "written") {
      expect(second.after.blocks[0]?.adapterKey).toBeNull();
    }

    const filesAfterSecond = readdirSync(peopleDir);
    expect(filesAfterSecond.some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  test("compare-before-rename stops as unconfirmed and leaves external edits untouched", async () => {
    const noteRelativePath = "wiki/people/ada-example.md";
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const externalEditText = `${readFileSync(noteFullPath, "utf8")}\n## My notes\n\n- Written by a person between preflight and rename.\n`;

    const surface = createObsidianNoteSurface(
      { wikiRoot: wiki, families: ["person"] },
      {
        beforeRename() {
          writeFileSync(noteFullPath, externalEditText, "utf8");
        },
      },
    );

    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const prepared = surface.prepare({
      base: base.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "2027-03 March",
            plain: "### 2027-03 March\nMust not overwrite person edit.",
            appearance: { kind: "command", writtenOn: "2027-03-01" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "compare-before-rename",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    const preflight = await surface.preflight(prepared.prepared);
    expect(preflight.kind).toBe("ok");

    const published = await surface.publish(prepared.prepared, {
      operationId: "op-race",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(published.kind).toBe("unconfirmed");
    expect(readFileSync(noteFullPath, "utf8")).toBe(externalEditText);
    const peopleDir = join(wiki, "wiki/people");
    expect(readdirSync(peopleDir).some((name) => name.endsWith(".tmp"))).toBe(
      false,
    );
  });
});

describe("spec Z check 2: callout rendering, fixture route, family check, note check and four-callout fixture note", () => {
  test("fixture route writes command, approved and draft callouts; folded example reads the same; hand-kept stays plain; family check and note check report zero findings", async () => {
    const stateHome = newStateHome();
    const noteRelativePath = "wiki/people/ada-example.md";
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "### Hand-kept note\n\nKept by hand without a callout.",
        ),
      },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: obsidianNoteSurface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const commandPlain =
      "### Standing facts\n- Lives in Brampton Bay\n- Prefers oat flat white";
    await putFixtureBlock(cli, wiki, {
      key: "Standing facts",
      plain: commandPlain,
      appearance: "command",
      writtenOn: currentUtcDay(),
      fields: "counted=2",
    });

    const afterCommandText = readFileSync(noteFullPath, "utf8");
    expect(afterCommandText).toMatch(
      /> \[!info\] Standing facts · written \d{1,2} [A-Z][a-z]{2} \d{4}\n>\n> - Lives in Brampton Bay\n> - Prefers oat flat white/,
    );
    expect(afterCommandText).not.toContain("don't edit");
    expect(afterCommandText).not.toContain("%%");
    expect(afterCommandText).toContain(
      "### Hand-kept note\n\nKept by hand without a callout.",
    );

    const stored = readItemStore(storeSelectionIn(stateHome));
    expect(stored.kind).toBe("ok");
    if (stored.kind === "ok") {
      const entry = stored.value.blockEntries.find(
        (item) => item.blockKey === "Standing facts",
      );
      expect(entry?.seal).toBe(independentSha256Seal(commandPlain));
    }

    const approvedPlain =
      "### 2027-02 February · Winter walk\nWalked along the river.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-02 February",
      plain: approvedPlain,
      appearance: "approved",
      fields: "counted=1",
    });

    const draftPlain =
      "### 2027-03 March · draft, closes 1 Apr\nDraft notes so far.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: draftPlain,
      appearance: "draft",
      fields: "counted=1",
    });

    const afterAllText = readFileSync(noteFullPath, "utf8");
    expect(afterAllText).toContain(
      "> [!success]- 2027-02 February · Winter walk\n>\n> Walked along the river.\n\n^c-2027-02",
    );
    expect(afterAllText).toContain(
      "> [!example] 2027-03 March · draft, closes 1 Apr\n>\n> Draft notes so far.\n\n^c-2027-03",
    );

    const familyRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(familyRun.kind).toBe("envelope");
    if (familyRun.kind === "envelope") {
      expect(familyRun.exitCode).toBe(0);
      expect(readFamilyCheckFindings(familyRun.envelope.result.data)).toEqual(
        [],
      );
    }

    const noteRun = runNoteCheck(["--wiki", wiki]);
    expect(noteRun.exitCode).toBe(0);
    expect(noteRun.envelope.result.data).toMatchObject({
      findingCount: 0,
      findings: [],
    });

    const foldedDraftText = afterAllText.replace(
      "> [!example] 2027-03 March",
      "> [!example]- 2027-03 March",
    );
    expect(foldedDraftText).not.toBe(afterAllText);
    writeFileSync(noteFullPath, foldedDraftText, "utf8");

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const foldedRead = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(foldedRead.kind).toBe("read");
    if (foldedRead.kind === "read") {
      expect(foldedRead.note.findings).toEqual([]);
      const draftBlock = foldedRead.note.blocks.find(
        (block) => block.key === "2027-03 March",
      );
      expect(draftBlock?.plain).toBe(draftPlain);
      expect(draftBlock?.appearance).toEqual({
        kind: "callout",
        callout: "example",
        titleNote: null,
        folded: true,
        hasClosingLine: false,
      });
    }
  });

  test("30 November four-callout fixture note passes note check with zero findings and reads back cleanly", async () => {
    expect(existsSync(calloutFixturePath)).toBe(true);
    const fixtureContent = readFileSync(calloutFixturePath, "utf8");
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": fixtureContent,
      },
    });

    const noteRun = runNoteCheck(["--wiki", wiki]);
    expect(noteRun.exitCode).toBe(0);
    expect(noteRun.envelope.result.data).toMatchObject({
      findingCount: 0,
      findings: [],
    });

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const outcome = await surface.read("person_ada_example", "Relationship");
    expect(outcome.kind).toBe("read");
    if (outcome.kind !== "read") return;
    expect(outcome.note.findings).toEqual([]);
    expect(outcome.note.blocks.map((block) => block.key)).toEqual([
      "The story so far",
      "Standing facts",
      "2026-10 Q4 Oct to Dec",
      "2026-07 Q3 Jul to Sep",
    ]);
  });
});

describe("spec Z check 9: chapter, draft, volume, generated and command titles round-trip byte for byte", () => {
  test("every listed title round-trips byte for byte with its key, block ID line, blank line separation, and plain form without block ID or empty quote line", async () => {
    const noteRelativePath = "wiki/people/ada-example.md";
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Relationship",
          "",
        ),
      },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const base = await surface.read("person_ada_example", "Relationship");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const cases = [
      {
        key: "The story so far",
        plain:
          "### The story so far\n- **Next:** Coffee on Sunday ([2027-03](#^c-2027-03)).",
        appearance: {
          kind: "generated",
          rebuiltAt: "30 Nov 2:15 am",
        } as const,
        expectedBlockId: null,
      },
      {
        key: "Standing facts",
        plain: "### Standing facts\n- Prefers oat flat white.",
        appearance: { kind: "command", writtenOn: "2026-11-30" } as const,
        expectedBlockId: null,
      },
      {
        key: "2027-03 March",
        plain:
          "### 2027-03 March · draft, closes 1 Apr\n1 Mar to 20 Mar 2027 so far.",
        appearance: { kind: "draft" } as const,
        expectedBlockId: "^c-2027-03",
      },
      {
        key: "2027-02 February",
        plain:
          "### 2027-02 February · The third anniversary\nCelebrated dinner.",
        appearance: { kind: "approved", folded: true } as const,
        expectedBlockId: "^c-2027-02",
      },
      {
        key: "2027-01 Q1 Jan to Mar",
        plain:
          "### 2027-01 Q1 Jan to Mar · Rain on the ridge\nHiked Kestrel Ridge.",
        appearance: { kind: "approved", folded: true } as const,
        expectedBlockId: "^c-2027-01",
      },
      {
        key: "2026",
        plain:
          "### 2026 · volume, 12 chapters · A year of moving\nFolded twelve chapters.",
        appearance: { kind: "approved", folded: true } as const,
        expectedBlockId: "^v-2026",
      },
    ];

    const prepared = surface.prepare({
      base: base.note,
      edit: cases.map((item) => ({
        kind: "put" as const,
        block: {
          key: item.key,
          plain: item.plain,
          appearance: item.appearance,
        },
      })),
      headerFields: [],
      privacy: "normal",
      intentKey: "check-9-round-trip",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    const preflight = await surface.preflight(prepared.prepared);
    expect(preflight.kind).toBe("ok");

    const published = await surface.publish(prepared.prepared, {
      operationId: "op-check-9",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(published.kind).toBe("written");
    if (published.kind !== "written") return;

    const rawNote = readFileSync(noteFullPath, "utf8");
    expect(rawNote).toContain(
      "> [!info] The story so far · rebuilt nightly, last 30 Nov 2:15 am\n>\n> - **Next:** Coffee on Sunday ([2027-03](#^c-2027-03)).\n\n> [!info] Standing facts · written 30 Nov 2026\n>\n> - Prefers oat flat white.",
    );
    for (const item of cases) {
      if (item.expectedBlockId !== null) {
        expect(rawNote).toContain(`\n\n${item.expectedBlockId}\n`);
      }
    }
    const blockIdLines = rawNote
      .split("\n")
      .filter((line) => /^\^[cv]-/.test(line));
    expect(blockIdLines).toEqual(
      cases.flatMap((item) =>
        item.expectedBlockId === null ? [] : [item.expectedBlockId],
      ),
    );

    const reread = await surface.read("person_ada_example", "Relationship");
    expect(reread.kind).toBe("read");
    if (reread.kind !== "read") return;
    expect(reread.note.findings).toEqual([]);
    expect(reread.note.blocks).toHaveLength(cases.length);

    for (let index = 0; index < cases.length; index += 1) {
      const expected = cases[index];
      const actual = reread.note.blocks[index];
      expect(actual?.key).toBe(expected?.key);
      expect(actual?.plain).toBe(expected?.plain);
      expect(actual?.plain).not.toMatch(/^\^c-/m);
      expect(actual?.plain).not.toMatch(/^\^v-/m);
      expect(actual?.plain?.split("\n")[1]).not.toBe(">");
      expect(actual?.plain?.split("\n")[1]).not.toBe("");
    }
  });
});
