import { parseBlockMarker } from "../src/block-marker/rules.ts";
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type {
  NoteSurface,
  NoteSurfaceFactory,
  ObservedBlock,
} from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { markerWiki } from "./support/block-marker-checks.ts";
import {
  generatedEditCase,
  placementFailures,
} from "./support/block-marker-edits.ts";
import type { GeneratedEditCase } from "./support/block-marker-edits.ts";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { noteWithRawBody } from "./support/obsidian-note-surface.ts";
import { putFixtureBlock } from "./support/seal-check.ts";

const placementSeed = 4;
const placementCaseCount = 300;

function movingNewBlocksAfterWrite(
  surfaceFor: NoteSurfaceFactory,
  move: (lines: string[], block: readonly string[]) => void,
): NoteSurfaceFactory {
  return (mount) => {
    const real = surfaceFor(mount);
    return {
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
        if (outcome.kind !== "written") return outcome;
        const path = join(mount.wikiRoot, "wiki/people/ada-example.md");
        const lines = readFileSync(path, "utf8").split("\n");
        const start = lines.findIndex(
          (line) => parseBlockMarker(line)?.key.startsWith("New ") === true,
        );
        const end = lines.findIndex(
          (line, index) =>
            index > start && parseBlockMarker(line)?.kind === "end",
        );
        if (start === -1 || end === -1) return outcome;
        const block = lines.splice(start, end - start + 1);
        move(lines, block);
        writeFileSync(path, lines.join("\n"));
        return outcome;
      },
      landed: (savedName) => real.landed(savedName),
      removeSavedFile: (savedName) => real.removeSavedFile(savedName),
    } satisfies NoteSurface;
  };
}

const splittingInserter = (surfaceFor: NoteSurfaceFactory) =>
  movingNewBlocksAfterWrite(surfaceFor, (lines, block) => {
    const split = lines.findIndex(
      (line, index) =>
        line.startsWith("Owner paragraph") &&
        (lines[index + 1] ?? "").startsWith("Owner paragraph"),
    );
    if (split !== -1) lines.splice(split + 1, 0, ...block);
  });

const appendingInserter = (surfaceFor: NoteSurfaceFactory) =>
  movingNewBlocksAfterWrite(surfaceFor, (lines, block) => {
    lines.push(...block, "");
  });

function generatedCases(count: number): readonly GeneratedEditCase[] {
  return Array.from({ length: count }, (_, index) =>
    generatedEditCase(placementSeed, index),
  );
}

const putNewPutExistingKeep: GeneratedEditCase = {
  index: -1,
  text: [
    "---",
    "family: person",
    'title: "Ada Example"',
    'summary: "Fictional person record."',
    'created: "2026-11-01"',
    "tags: [example-wiki]",
    'record_id: "person_ada_example"',
    "---",
    "",
    "## Fixture blocks",
    "",
    "Owner paragraph first line.",
    "Owner paragraph second line.",
    "",
    startMarker("Existing A"),
    "> [!info] Existing A · written 30 Nov 2026",
    endMarker("Existing A"),
    "",
    startMarker("Existing B"),
    "> [!info] Existing B · written 30 Nov 2026",
    endMarker("Existing B"),
    "",
  ].join("\n"),
  paragraphs: [["Owner paragraph first line.", "Owner paragraph second line."]],
  steps: [
    { kind: "put-new", key: "New block" },
    { kind: "put-existing", key: "Existing A" },
    { kind: "keep", key: "Existing B" },
  ],
};

describe("block markers check 4: new blocks follow the edit order without moving a block or splitting a paragraph", () => {
  test("block markers check 4: generated edits place each new block before the next block of the edit the note holds, else at the section's end", async () => {
    const cases = generatedCases(placementCaseCount);
    expect(
      cases.filter((item) => item.paragraphs.some((p) => p.length > 1)).length,
    ).toBeGreaterThan(placementCaseCount / 2);
    const failures = await placementFailures(
      obsidianNoteSurface,
      markerWiki(),
      [...cases, putNewPutExistingKeep],
    );
    expect(failures).toEqual([]);
  });

  test("block markers check 4 negative control: an inserter that splits a paragraph fails the check", async () => {
    const failures = await placementFailures(
      splittingInserter(obsidianNoteSurface),
      markerWiki(),
      [putNewPutExistingKeep],
    );
    expect(failures).toContain(
      'case -1: paragraph "Owner paragraph first line." was split',
    );
  });

  test("block markers check 4 negative control: an edit [put new, put existing, keep] read back out of order fails the check", async () => {
    const failures = await placementFailures(
      appendingInserter(obsidianNoteSurface),
      markerWiki(),
      [putNewPutExistingKeep],
    );
    expect(failures).toContain(
      'case -1: read back out of edit order ["Existing A","Existing B","New block"]',
    );
  });
});

const markedCommandBlock = (key: string) => [
  startMarker(key),
  `> [!info] ${key} · written 1 Dec 2026`,
  ">",
  `> - Text of ${key}.`,
  endMarker(key),
];

function wikiWithPersonHeadings(body: string): {
  readonly wiki: string;
  readonly notePath: string;
} {
  const wiki = ingestionWiki({
    notes: { "wiki/people/ada-example.md": noteWithRawBody(body) },
  });
  const tablePath = join(wiki, "family-table.json");
  const table = parseJsonRecord(readFileSync(tablePath, "utf8"), "table");
  const families = Array.isArray(table["families"]) ? table["families"] : [];
  writeFileSync(
    tablePath,
    JSON.stringify({
      ...table,
      families: families.map((family: unknown) =>
        readObject(family, "family", (record) =>
          record["family"] === "person"
            ? {
                ...record,
                headings: [
                  { name: "Overview", optional: false },
                  { name: "Fixture blocks", optional: true },
                  { name: "My notes", optional: true },
                ],
              }
            : record,
        ),
      ),
    }),
  );
  return { wiki, notePath: join(wiki, "wiki/people/ada-example.md") };
}

async function putThroughFixtureRoute(wiki: string): Promise<void> {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: newStateHome() },
    ingestion: true,
  });
  await putFixtureBlock(cli, wiki, {
    key: "Standing facts",
    plain: "### Standing facts\n- Text of Standing facts.",
    writtenOn: "2026-12-01",
  });
}

describe("block markers check 4: a missing section heading goes before the next heading the heading rule lists", () => {
  test("block markers check 4: the missing heading is inserted before the next listed heading the note holds", async () => {
    const { wiki, notePath } = wikiWithPersonHeadings(
      "# Ada Example\n\n## Overview\n\nFictional overview.\n\n## My notes\n\nPersonal note.",
    );
    await putThroughFixtureRoute(wiki);
    expect(readFileSync(notePath, "utf8")).toBe(
      noteWithRawBody(
        [
          "# Ada Example",
          "",
          "## Overview",
          "",
          "Fictional overview.",
          "",
          "## Fixture blocks",
          "",
          ...markedCommandBlock("Standing facts"),
          "",
          "## My notes",
          "",
          "Personal note.",
        ].join("\n"),
      ),
    );
  });

  test("block markers check 4: with no later listed heading in the note, the missing heading goes at the note's end", async () => {
    const { wiki, notePath } = wikiWithPersonHeadings(
      "# Ada Example\n\n## Overview\n\nFictional overview.\n\n## Owner extras\n\nOwner text.",
    );
    await putThroughFixtureRoute(wiki);
    expect(readFileSync(notePath, "utf8")).toBe(
      noteWithRawBody(
        [
          "# Ada Example",
          "",
          "## Overview",
          "",
          "Fictional overview.",
          "",
          "## Owner extras",
          "",
          "Owner text.",
          "",
          "## Fixture blocks",
          "",
          ...markedCommandBlock("Standing facts"),
        ].join("\n"),
      ),
    );
  });
});

describe("block markers check 4: an unclosed code fence refuses the write", () => {
  const cases = [
    {
      name: "at the insertion point",
      body: [
        "## Fixture blocks",
        "",
        "```text",
        ...markedCommandBlock("Kept"),
        "```",
        "",
        "## My notes",
      ],
      edit: (keep: ObservedBlock) => [
        newPut("New block"),
        { kind: "keep" as const, block: keep },
      ],
    },
    {
      name: "at the end of the section's read",
      body: [
        "## Fixture blocks",
        "",
        ...markedCommandBlock("Kept"),
        "",
        "```text",
        "## My notes",
      ],
      edit: () => [newPut("Kept")],
    },
  ];
  for (const item of cases) {
    test(`block markers check 4: an unclosed fence ${item.name} refuses the write with the note unchanged`, async () => {
      const text = noteWithRawBody(item.body.join("\n"));
      const wiki = ingestionWiki({
        notes: { "wiki/people/ada-example.md": text },
      });
      const surface = obsidianNoteSurface({
        wikiRoot: wiki,
        families: ["person"],
      });
      const base = await surface.read("person_ada_example", "Fixture blocks");
      expect(base.kind).toBe("read");
      if (base.kind !== "read") return;
      const kept = base.note.blocks[0];
      expect(kept?.key).toBe("Kept");
      if (kept === undefined) return;
      const prepared = surface.prepare({
        base: base.note,
        edit: item.edit(kept),
        headerFields: [],
        privacy: "normal",
        intentKey: `fence-${item.name}`,
        commandIdentity: "fixture-wiki.fixture-block.put",
      });
      expect(prepared.kind).toBe("refused");
      if (prepared.kind === "refused") {
        expect(prepared.fault.kind).toBe("invalid-edit");
        expect(prepared.fault.repair).toContain("code fence");
      }
      expect(
        readFileSync(join(wiki, "wiki/people/ada-example.md"), "utf8"),
      ).toBe(text);
    });
  }
});

function newPut(key: string) {
  return {
    kind: "put" as const,
    block: {
      key,
      plain: `### ${key}\n- New text.`,
      appearance: { kind: "command" as const, writtenOn: "2026-12-01" },
    },
  };
}

describe("block markers check 4: adding a missing heading keeps owner bytes", () => {
  test("block markers check 4: blank lines the owner left before the next heading stay as they were", async () => {
    const { wiki, notePath } = wikiWithPersonHeadings(
      "# Ada Example\n\n## Overview\n\nFictional overview.\n\n\n\n## My notes\n\nPersonal note.",
    );
    await putThroughFixtureRoute(wiki);
    expect(readFileSync(notePath, "utf8")).toBe(
      noteWithRawBody(
        [
          "# Ada Example",
          "",
          "## Overview",
          "",
          "Fictional overview.",
          "",
          "",
          "",
          "## Fixture blocks",
          "",
          ...markedCommandBlock("Standing facts"),
          "",
          "## My notes",
          "",
          "Personal note.",
        ].join("\n"),
      ),
    );
  });

  test("block markers check 4: an unreadable family table refuses a write that needs a missing heading, before any effect", async () => {
    const wiki = ingestionWiki();
    writeFileSync(join(wiki, "family-table.json"), "{ not json");
    const surface = memoryNoteSurface({
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          headerFields: { family: "person" },
          sections: { Overview: [] },
        },
      ],
    });
    const outcome = await fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () => surface,
    }).inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "Standing facts",
      "--plain",
      "### Standing facts\n- Likes coffee",
    ]);
    expect(
      outcome.kind === "envelope" ? outcome.envelope.message : "",
    ).toContain("family-table.json");
    const read = await surface.read("person_ada_example", "Fixture blocks");
    expect(read.kind === "read" ? read.note.blocks : null).toEqual([]);
  });
});

type RepeatedHeadingStep = "keep A" | "put A" | "keep B" | "put B" | "put New";

function repeatedHeadingEdits(): readonly (readonly RepeatedHeadingStep[])[] {
  const choices: readonly (readonly (RepeatedHeadingStep | null)[])[] = [
    [null, "keep A", "put A"],
    [null, "keep B", "put B"],
    [null, "put New"],
  ];
  const orderings = (
    steps: readonly RepeatedHeadingStep[],
  ): RepeatedHeadingStep[][] =>
    steps.length <= 1
      ? [[...steps]]
      : steps.flatMap((step, index) =>
          orderings(steps.filter((_, other) => other !== index)).map((rest) => [
            step,
            ...rest,
          ]),
        );
  const edits: RepeatedHeadingStep[][] = [];
  for (const a of choices[0] ?? []) {
    for (const b of choices[1] ?? []) {
      for (const added of choices[2] ?? []) {
        const steps = [a, b, added].filter((step) => step !== null);
        if (steps.length > 0) edits.push(...orderings(steps));
      }
    }
  }
  return edits;
}

describe("block markers check 4: a section heading the note repeats", () => {
  const repeatedText = noteWithRawBody(
    [
      "## Fixture blocks",
      "",
      ...markedCommandBlock("A"),
      "",
      "## My notes",
      "",
      "Owner paragraph.",
      "",
      "## Fixture blocks",
      "",
      ...markedCommandBlock("B"),
    ].join("\n"),
  );

  test("block markers check 4: every edit of a section whose later copy holds a marked block is refused before any effect, naming the heading", async () => {
    const edits = repeatedHeadingEdits();
    expect(edits.length).toBe(45);
    const wiki = ingestionWiki({
      notes: { "wiki/people/ada-example.md": repeatedText },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;
    expect(base.note.blocks.map((block) => block.key)).toEqual(["A", "B"]);
    const [a, b] = base.note.blocks;
    if (a === undefined || b === undefined) return;
    const entryFor = (step: RepeatedHeadingStep) => {
      if (step === "keep A") return { kind: "keep" as const, block: a };
      if (step === "keep B") return { kind: "keep" as const, block: b };
      return newPut(step.slice("put ".length));
    };
    const notRefused = edits.flatMap((steps) => {
      const prepared = surface.prepare({
        base: base.note,
        edit: steps.map(entryFor),
        headerFields: [],
        privacy: "normal",
        intentKey: `repeated-${steps.join("-")}`,
        commandIdentity: "fixture-wiki.fixture-block.put",
      });
      return prepared.kind === "refused" &&
        prepared.fault.kind === "invalid-edit" &&
        prepared.fault.repair ===
          'Section "Fixture blocks" appears 2 times in the note and a later copy holds a marked block; nothing was written. Merge the repeated "## Fixture blocks" headings into one, or rename all but one, then run the command again.'
        ? []
        : [`[${steps.join(", ")}] was ${prepared.kind}`];
    });
    expect(notRefused).toEqual([]);
    expect(readFileSync(join(wiki, "wiki/people/ada-example.md"), "utf8")).toBe(
      repeatedText,
    );
  });
});
