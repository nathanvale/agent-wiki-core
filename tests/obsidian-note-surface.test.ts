import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { noteSurfaceConformance } from "agent-wiki-core/note-surface-kit";
import type { NoteSurfaceConformanceSubject } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import {
  createObsidianNoteSurface,
  obsidianWriteFaultPoints,
} from "../src/note-surface/obsidian.ts";
import type { ObsidianWriteStage } from "../src/note-surface/obsidian.ts";
import { collectFilesRecursively } from "./support/files.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { root } from "./support/wiki.ts";

function conformanceSubjectForObsidian(): NoteSurfaceConformanceSubject {
  return {
    create() {
      const noteRelativePath = "wiki/people/ada-example.md";
      const noteText = noteWithSection(
        "person_ada_example",
        "Fixture blocks",
        "### 2027-02 February\nKept native block.",
      ).replace(
        'summary: "Fictional person record."',
        'summary: "Ada is a fictional person record."',
      );
      const wiki = ingestionWiki({
        notes: {
          [noteRelativePath]: noteText,
        },
      });
      const tablePath = join(wiki, "family-table.json");
      const rawTable = readFileSync(tablePath, "utf8");
      const updatedTable = rawTable.replace(
        '"familyFields": []',
        '"familyFields": [{"name":"conformance_note","valueType":"text","required":false},{"name":"conformance_optional","valueType":"text","required":false},{"name":"conformance_resume","valueType":"text","required":false}]',
      );
      writeFileSync(tablePath, updatedTable);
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

  test("conformance kit reports zero findings for obsidianNoteSurface over a temporary wiki including header-fields-read-back", async () => {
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
