import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { join } from "node:path";
import ts from "typescript";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface, NoteSurfaceFactory } from "agent-wiki-core/notes";
import { readBlockMarkers } from "../src/block-marker/rules.ts";
import { nativeBlockHandle } from "../src/note-surface/rules.ts";
import { collectFilesRecursively } from "./support/files.ts";
import { root } from "./support/wiki.ts";
import {
  codeFenceCases,
  endMarker,
  generatedMarkerNote,
  startMarker,
} from "./support/block-marker-notes.ts";
import type {
  CodeFenceCase,
  GeneratedNote,
} from "./support/block-marker-notes.ts";
import {
  markerGrammarFailures,
  markerNotePath,
  markerWiki,
} from "./support/block-marker-checks.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import {
  noteWithRawBody,
  publishEdit,
} from "./support/obsidian-note-surface.ts";

const grammarSeed = 184;
const generatedNoteCount = 1_000;
const notesPerTest = 250;
const generationTimeoutMilliseconds = 60_000;

function generatedNotes(from: number, count: number): readonly GeneratedNote[] {
  return Array.from({ length: count }, (_, offset) =>
    generatedMarkerNote(grammarSeed, from + offset),
  );
}

function mutantWriterChangingOneOwnerByte(
  surfaceFor: NoteSurfaceFactory,
): NoteSurfaceFactory {
  return (mount) => {
    const real = surfaceFor(mount);
    return {
      ...real,
      get profile() {
        return real.profile;
      },
      list: (options) => real.list(options),
      read: (recordId, section, options) =>
        real.read(recordId, section, options),
      prepare: (input) => real.prepare(input),
      preflight: (prepared, signal) => real.preflight(prepared, signal),
      async publish(prepared, run) {
        const outcome = await real.publish(prepared, run);
        if (outcome.kind === "written") {
          const path = join(mount.wikiRoot, markerNotePath);
          const text = readFileSync(path, "utf8");
          writeFileSync(
            path,
            text.replace("Fictional overview.", "Fictional overview!"),
          );
        }
        return outcome;
      },
      landed: (savedName) => real.landed(savedName),
      removeSavedFile: (savedName) => real.removeSavedFile(savedName),
    } satisfies NoteSurface;
  };
}

function mutantReaderReturningFaultedPairs(
  surfaceFor: NoteSurfaceFactory,
): NoteSurfaceFactory {
  return (mount) => {
    const real = surfaceFor(mount);
    return {
      ...real,
      get profile() {
        return real.profile;
      },
      list: (options) => real.list(options),
      async read(recordId, section, options) {
        const outcome = await real.read(recordId, section, options);
        if (outcome.kind !== "read") return outcome;
        const faulted = outcome.note.findings.flatMap((finding) =>
          finding.block === null ? [] : [finding.block],
        );
        return {
          kind: "read",
          note: {
            ...outcome.note,
            blocks: [
              ...outcome.note.blocks,
              ...faulted.map((key) => ({
                key,
                plain: `### ${key}`,
                sealedText: `### ${key}`,
                appearance: { kind: "plain" as const },
                handle: nativeBlockHandle(),
                adapterKey: null,
              })),
            ],
          },
        };
      },
      prepare: (input) => real.prepare(input),
      preflight: (prepared, signal) => real.preflight(prepared, signal),
      publish: (prepared, run) => real.publish(prepared, run),
      landed: (savedName) => real.landed(savedName),
      removeSavedFile: (savedName) => real.removeSavedFile(savedName),
    } satisfies NoteSurface;
  };
}

describe("block markers check 2: generated marker grammar over 1,000 notes", () => {
  for (let from = 0; from < generatedNoteCount; from += notesPerTest) {
    test(
      `block markers check 2: notes ${String(from)} to ${String(from + notesPerTest - 1)} read back, keep owner bytes and refuse only faulted keys`,
      async () => {
        const notes = generatedNotes(from, notesPerTest);
        const plantedFaults = notes.flatMap((note) =>
          note.sections.flatMap((section) => section.faults),
        );
        expect(plantedFaults.length).toBeGreaterThan(notesPerTest / 4);
        expect(new Set(plantedFaults.map((fault) => fault.kind))).toEqual(
          new Set(["missing-end", "end-first", "nested", "twice"]),
        );
        expect(notes.some((note) => note.eol === "\r\n")).toBe(true);
        const failures = await markerGrammarFailures(
          obsidianNoteSurface,
          markerWiki(),
          notes,
        );
        expect(failures).toEqual([]);
      },
      generationTimeoutMilliseconds,
    );
  }

  test("block markers check 2 negative control: a writer that changes one byte outside the markers fails the check", async () => {
    const failures = await markerGrammarFailures(
      mutantWriterChangingOneOwnerByte(obsidianNoteSurface),
      markerWiki(),
      generatedNotes(0, 20),
    );
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain("changed bytes outside its markers");
  });

  test("block markers check 2 negative control: a reader that returns a faulted pair as a block fails the check", async () => {
    const failures = await markerGrammarFailures(
      mutantReaderReturningFaultedPairs(obsidianNoteSurface),
      markerWiki(),
      generatedNotes(0, 20),
    );
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.join("\n")).toContain("read as a block");
  });
});

describe("block markers check 2: fenced code blocks keep block markers as owner text", () => {
  test("block markers check 2: BEGIN and END markers inside a fenced example under Facts read as text and a put leaves the code block untouched", async () => {
    const fencedExample = [
      "```markdown",
      startMarker("Standing facts"),
      "### Standing facts",
      "- Example fact.",
      endMarker("Standing facts"),
      "```",
    ].join("\n");
    const unfencedBody = [
      "## Facts",
      "",
      startMarker("Standing facts"),
      "> [!info] Standing facts · written 1 Dec 2026",
      ">",
      "> - Real fact.",
      endMarker("Standing facts"),
    ].join("\n");
    const unfencedWiki = ingestionWiki({
      notes: { [markerNotePath]: noteWithRawBody(unfencedBody) },
    });
    const unfencedSurface = obsidianNoteSurface({
      wikiRoot: unfencedWiki,
      families: ["person"],
    });
    const unfencedRead = await unfencedSurface.read(
      "person_ada_example",
      "Facts",
    );
    expect(unfencedRead.kind).toBe("read");
    if (unfencedRead.kind !== "read") return;
    expect(unfencedRead.note.blocks.map((block) => block.key)).toEqual([
      "Standing facts",
    ]);

    const fencedBody = ["## Facts", "", fencedExample].join("\n");
    const fencedWiki = ingestionWiki({
      notes: { [markerNotePath]: noteWithRawBody(fencedBody) },
    });
    const noteFullPath = join(fencedWiki, markerNotePath);
    const surface = obsidianNoteSurface({
      wikiRoot: fencedWiki,
      families: ["person"],
    });
    const base = await surface.read("person_ada_example", "Facts");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;
    expect(base.note.blocks).toEqual([]);
    expect(base.note.findings).toEqual([]);

    const { published } = await publishEdit(
      surface,
      base.note,
      [
        {
          kind: "put",
          block: {
            key: "Standing facts",
            plain: "### Standing facts\n- Prefers tea.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      "fenced-standing-facts",
    );
    expect(published.kind).toBe("written");
    const writtenText = readFileSync(noteFullPath, "utf8");
    expect(writtenText).toContain(fencedExample);

    const afterPut = await surface.read("person_ada_example", "Facts");
    expect(afterPut.kind).toBe("read");
    if (afterPut.kind !== "read") return;
    expect(afterPut.note.blocks.map((block) => block.key)).toEqual([
      "Standing facts",
    ]);
    expect(afterPut.note.blocks[0]?.plain).toBe(
      "### Standing facts\n- Prefers tea.",
    );
    expect(afterPut.note.findings).toEqual([]);
  });

  test("block markers check 2: generated fence matrix treats all fenced markers as text and reads only unfenced markers", () => {
    const payloads: readonly (readonly string[])[] = [
      [
        startMarker("Standing facts"),
        "### Standing facts",
        endMarker("Standing facts"),
      ],
      [startMarker("Orphan start")],
      [endMarker("Orphan end")],
      [
        startMarker("Duplicate"),
        endMarker("Duplicate"),
        startMarker("Duplicate"),
        endMarker("Duplicate"),
      ],
    ];
    const fenceSpecs = codeFenceCases();
    const checkFencePayload = (
      spec: CodeFenceCase,
      payload: readonly string[],
    ): readonly string[] => {
      const innerLines =
        spec.shorter === null
          ? [...payload]
          : [spec.shorter, ...payload, `${spec.fence}info`];
      const closedNote = [
        "## Facts",
        "",
        `${spec.indent}${spec.fence}${spec.info}`,
        ...innerLines,
        `${spec.indent}${spec.fence}  `,
        "",
        startMarker("Real block"),
        "### Real block",
        endMarker("Real block"),
      ].join(spec.eol);
      const closedRead = readBlockMarkers(closedNote, 0);
      const unclosedNote = [
        "## Facts",
        "",
        `${spec.indent}${spec.fence}${spec.info}`,
        ...innerLines,
      ].join(spec.eol);
      const unclosedRead = readBlockMarkers(unclosedNote, 0);
      const label = `${spec.char}x${String(spec.length)} indent=${String(spec.indent.length)} info=${spec.info} eol=${JSON.stringify(spec.eol)}`;
      const issues: string[] = [];
      if (
        closedRead.pairs.map((pair) => pair.key).join(",") !== "Real block" ||
        closedRead.unpaired.length !== 0
      ) {
        issues.push(
          `closed ${label}: pairs=${JSON.stringify(closedRead.pairs)} unpaired=${JSON.stringify(closedRead.unpaired)}`,
        );
      }
      if (
        unclosedRead.pairs.length !== 0 ||
        unclosedRead.unpaired.length !== 0
      ) {
        issues.push(
          `unclosed ${label}: pairs=${JSON.stringify(unclosedRead.pairs)} unpaired=${JSON.stringify(unclosedRead.unpaired)}`,
        );
      }
      return issues;
    };

    const failures = fenceSpecs.flatMap((spec) =>
      payloads.flatMap((payload) => checkFencePayload(spec, payload)),
    );
    expect(fenceSpecs.length * payloads.length * 2).toBeGreaterThan(200);
    expect(failures).toEqual([]);

    const fourSpaceNonFence = [
      "## Facts",
      "",
      "    ```markdown",
      startMarker("Outside fence"),
      "### Outside fence",
      endMarker("Outside fence"),
      "    ```",
    ].join("\n");
    expect(
      readBlockMarkers(fourSpaceNonFence, 0).pairs.map((pair) => pair.key),
    ).toEqual(["Outside fence"]);

    const backtickInInfoNonFence = [
      "## Facts",
      "",
      "```foo`bar",
      startMarker("Outside info"),
      "### Outside info",
      endMarker("Outside info"),
      "```",
    ].join("\n");
    expect(
      readBlockMarkers(backtickInInfoNonFence, 0).pairs.map((pair) => pair.key),
    ).toEqual(["Outside info"]);
  });
});

function specifiersLeavingFolder(input: {
  readonly folder: string;
  readonly file: string;
  readonly source: string;
}): readonly string[] {
  const imported = ts.preProcessFile(input.source, true, true).importedFiles;
  return imported
    .map((entry) => entry.fileName)
    .filter((specifier) => {
      if (specifier.startsWith("node:")) return false;
      if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
        return true;
      }
      const target = join(input.folder, dirname(input.file), specifier);
      return !target.startsWith(`${input.folder}/`);
    });
}

describe("the block marker module stands alone", () => {
  test("the import reader refuses every specifier outside the folder, in every import form, and keeps relative and node: imports", () => {
    const folder = "/wiki-core/src/block-marker";
    const importForms = [
      (specifier: string) => `import { a } from "${specifier}";`,
      (specifier: string) => `import type { A } from "${specifier}";`,
      (specifier: string) => `import "${specifier}";`,
      (specifier: string) => `export { a } from "${specifier}";`,
      (specifier: string) => `export * from "${specifier}";`,
      (specifier: string) => `const a = await import("${specifier}");`,
      (specifier: string) => `const a = require("${specifier}");`,
      (specifier: string) => `import a = require("${specifier}");`,
    ];
    const refused = [
      "zod",
      "@scope/package",
      "agent-wiki-core/notes",
      "fs",
      "bun:test",
      "/wiki-core/src/block-marker/rules.ts",
      "../../shared/text.ts",
      "../../../note/rules.ts",
      "../../block-marker-copy/rules.ts",
    ];
    const kept = ["node:fs", "./rules.ts", "../rules.ts", "./deeper/x.ts"];
    for (const form of importForms) {
      for (const specifier of refused) {
        expect(
          specifiersLeavingFolder({
            folder,
            file: "write/rules.ts",
            source: form(specifier),
          }),
          form(specifier),
        ).toEqual([specifier]);
      }
      for (const specifier of kept) {
        expect(
          specifiersLeavingFolder({
            folder,
            file: "write/rules.ts",
            source: form(specifier),
          }),
          form(specifier),
        ).toEqual([]);
      }
    }
  });

  test("src/block-marker/ imports nothing outside its own folder, so it lifts into a shared package unchanged", () => {
    const folder = join(root, "src/block-marker");
    const files = collectFilesRecursively(folder).filter((name) =>
      name.endsWith(".ts"),
    );
    expect(files.toSorted()).toEqual([
      "refusal-line.ts",
      "rules.ts",
      "write/rules.ts",
    ]);
    const leaving = files.flatMap((file) =>
      specifiersLeavingFolder({
        folder,
        file,
        source: readFileSync(join(folder, file), "utf8"),
      }).map((specifier) => `${file}: ${specifier}`),
    );
    expect(leaving).toEqual([]);
  });
});
