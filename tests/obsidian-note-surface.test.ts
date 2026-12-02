import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { noteSurfaceConformance } from "agent-wiki-core/note-surface-kit";
import type { NoteSurfaceConformanceSubject } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface } from "agent-wiki-core/notes";
import {
  createObsidianNoteSurface,
  obsidianWriteFaultPoints,
} from "../src/note-surface/obsidian.ts";
import type { ObsidianWriteStage } from "../src/note-surface/obsidian.ts";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import { collectFilesRecursively } from "./support/files.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { root } from "./support/wiki.ts";

function forwardedSurface(surface: NoteSurface): NoteSurface {
  return {
    get profile() {
      return surface.profile;
    },
    list: (options) => surface.list(options),
    read: (recordId, section, options) =>
      surface.read(recordId, section, options),
    prepare: (input) => surface.prepare(input),
    preflight: (prepared, signal) => surface.preflight(prepared, signal),
    publish: (prepared, run) => surface.publish(prepared, run),
    landed: (savedName) => surface.landed(savedName),
    removeSavedFile: (savedName) => surface.removeSavedFile(savedName),
  };
}

function profileLimitFailures(limits: readonly string[]): readonly string[] {
  const failures: string[] = [];
  if (
    !limits.some(
      (limit) =>
        limit.includes("second compare") &&
        limit.includes("rename") &&
        limit.includes("lost"),
    )
  ) {
    failures.push(
      "the profile does not state that a save between the second compare and the rename is lost",
    );
  }
  if (
    !limits.some(
      (limit) =>
        limit.includes("temporary file deleted by hand") &&
        limit.includes("landed"),
    )
  ) {
    failures.push(
      "the profile does not state that a temporary file deleted by hand after a crash reads as landed",
    );
  }
  return failures;
}

function conformanceSubjectForObsidian(
  adapterCopy: (surface: NoteSurface, notePath: string) => NoteSurface = (
    surface,
  ) => surface,
): NoteSurfaceConformanceSubject {
  return {
    create() {
      const noteRelativePath = "wiki/people/ada-example.md";
      const wiki = ingestionWiki({
        notes: {
          [noteRelativePath]: noteWithSection(
            "person_ada_example",
            "Fixture blocks",
            [
              startMarker("2027-02 February"),
              "> [!example] 2027-02 February",
              ">",
              "> Kept native block.",
              "",
              "^c-2027-02",
              endMarker("2027-02 February"),
            ].join("\n"),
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
        surface: adapterCopy(surface, noteFullPath),
        recordId: "person_ada_example",
        section: "Fixture blocks",
        expectedRecords: [{ recordId: "person_ada_example", family: "person" }],
        editExternally() {
          const existing = readFileSync(noteFullPath, "utf8");
          writeFileSync(noteFullPath, `${existing}\nExternal note edit.\n`);
        },
        nativeBytesOf(_recordId, _section, key) {
          const text = readFileSync(noteFullPath, "utf8");
          const start = text.indexOf(startMarker(key));
          const end = text.indexOf(endMarker(key), start);
          if (start === -1 || end === -1) return null;
          return text.slice(start, end + endMarker(key).length);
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
        headerFieldCheck: {
          writes: [
            { name: "summary", value: "Ada example, written by the kit." },
            { name: "aliases", value: ["Ada E", "true"] },
          ],
          expectedOrder: [
            "family",
            "title",
            "summary",
            "created",
            "tags",
            "record_id",
            "aliases",
          ],
        },
      };
    },
  };
}

describe("spec Z check 1 (block markers check 9): obsidianNoteSurface public surface, conformance kit, import boundary and compare-before-rename", () => {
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
      limits: [
        "A save in the instant between the second compare and the rename is lost: there is no await between them, and file locking is out of scope.",
        "A temporary file deleted by hand after a crash reads as landed.",
      ],
    });
  });

  test("block markers check 9: the conformance kit reports zero findings for the Obsidian adapter, its header check included", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectForObsidian(),
    );
    expect(findings).toEqual([]);
  });

  test("block markers check 9 negative control: an adapter copy that drops one written header field gets the kit's header finding", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectForObsidian((surface) => ({
        ...forwardedSurface(surface),
        prepare: (input) =>
          surface.prepare({
            ...input,
            headerFields: input.headerFields.slice(1),
          }),
      })),
    );
    expect(findings.map((finding) => finding.check)).toContain(
      "header-fields-read-back",
    );
  });

  test("block markers check 9 negative control: an adapter copy that changes one kept byte gets a kit finding", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectForObsidian((surface, notePath) => ({
        get profile() {
          return surface.profile;
        },
        list: (options) => surface.list(options),
        read: (recordId, section, options) =>
          surface.read(recordId, section, options),
        prepare: (input) => surface.prepare(input),
        preflight: (prepared, signal) => surface.preflight(prepared, signal),
        async publish(prepared, run) {
          const outcome = await surface.publish(prepared, run);
          if (outcome.kind === "written") {
            const text = readFileSync(notePath, "utf8");
            writeFileSync(
              notePath,
              text.replace("Kept native block.", "Kept native block!"),
            );
          }
          return outcome;
        },
        landed: (savedName) => surface.landed(savedName),
        removeSavedFile: (savedName) => surface.removeSavedFile(savedName),
      })),
    );
    expect(findings.map((finding) => finding.check)).toContain(
      "keep-preserves-native",
    );
  });

  test("block markers check 7: the kit's second-compare and saved-name checks report zero findings for the Obsidian adapter", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectForObsidian(),
    );
    expect(
      findings.filter((finding) =>
        ["publish-second-compare", "saved-name-before-landing"].includes(
          finding.check,
        ),
      ),
    ).toEqual([]);
  });

  test("block markers check 7 negative control: a surface copy that skips the second compare gets a kit finding", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectForObsidian((surface, notePath) => {
        let preflightBytes: Buffer | null = null;
        return {
          ...forwardedSurface(surface),
          async preflight(prepared, signal) {
            preflightBytes = readFileSync(notePath);
            return surface.preflight(prepared, signal);
          },
          publish(prepared, run) {
            if (preflightBytes !== null)
              writeFileSync(notePath, preflightBytes);
            return surface.publish(prepared, run);
          },
        };
      }),
    );
    expect(findings.map((finding) => finding.check)).toContain(
      "publish-second-compare",
    );
  });

  test("block markers check 7 negative control: a surface copy that saves its name after writing gets a kit finding", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectForObsidian((surface) => ({
        ...forwardedSurface(surface),
        async publish(prepared, run) {
          const names: string[] = [];
          const outcome = await surface.publish(prepared, {
            ...run,
            checkpoint: (savedName) => {
              names.push(savedName);
              return Promise.resolve();
            },
          });
          for (const name of names) await run.checkpoint(name);
          return outcome;
        },
      })),
    );
    expect(findings.map((finding) => finding.check)).toContain(
      "saved-name-before-landing",
    );
  });

  test("block markers check 7: the Obsidian profile states its two limits", () => {
    const profile = obsidianNoteSurface({
      wikiRoot: ingestionWiki(),
      families: ["person"],
    }).profile;
    expect(profileLimitFailures(profile.limits)).toEqual([]);
  });

  test("block markers check 7 negative control: a profile that omits the limits fails", () => {
    expect(profileLimitFailures([])).toEqual([
      "the profile does not state that a save between the second compare and the rename is lost",
      "the profile does not state that a temporary file deleted by hand after a crash reads as landed",
    ]);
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

  test("publish saves its temporary file's name through checkpoint after writing it, an unconfirmed write keeps that file, a later write leaves it, and only discard removes it; a put whose key and heading disagree is refused", async () => {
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

    const savedNames: string[] = [];
    const publishRun = (operationId: string) => ({
      operationId,
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: (savedName: string) => {
        savedNames.push(savedName);
        return Promise.resolve();
      },
    });
    const first = await surface.publish(prepared.prepared, publishRun("op-1"));
    expect(first.kind).toBe("unconfirmed");
    const firstName = "wiki/people/.ada-example.md.op-1.tmp";
    expect(savedNames).toEqual([firstName]);
    expect(existsSync(join(wiki, firstName))).toBe(true);
    expect(await surface.landed(firstName)).toBe(false);

    const second = await surface.publish(prepared.prepared, publishRun("op-2"));
    expect(second.kind).toBe("written");
    const secondName = "wiki/people/.ada-example.md.op-2.tmp";
    expect(savedNames).toEqual([firstName, secondName]);
    if (second.kind === "written") {
      expect(second.after.blocks[0]?.adapterKey).toBeNull();
    }
    expect(await surface.landed(secondName)).toBe(true);
    expect(existsSync(join(wiki, firstName))).toBe(true);

    await surface.removeSavedFile(firstName);
    expect(existsSync(join(wiki, firstName))).toBe(false);
    expect(
      readdirSync(join(wiki, "wiki/people")).some((name) =>
        name.endsWith(".tmp"),
      ),
    ).toBe(false);
  });

  test("the second compare before the rename stops as unconfirmed, leaves external edits untouched and keeps the temporary file, which reads as never started", async () => {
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

    const savedNames: string[] = [];
    const published = await surface.publish(prepared.prepared, {
      operationId: "op-race",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: (name) => {
        savedNames.push(name);
        return Promise.resolve();
      },
    });
    expect(published.kind).toBe("unconfirmed");
    expect(readFileSync(noteFullPath, "utf8")).toBe(externalEditText);
    expect(savedNames).toEqual(["wiki/people/.ada-example.md.op-race.tmp"]);
    expect(
      existsSync(join(wiki, "wiki/people/.ada-example.md.op-race.tmp")),
    ).toBe(true);
    expect(
      await surface.landed("wiki/people/.ada-example.md.op-race.tmp"),
    ).toBe(false);
  });
});
