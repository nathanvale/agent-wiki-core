import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { sectionAccessFor } from "agent-wiki-core/commands";
import type { WikiCoreOptions } from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readSection } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { readRecords } from "../src/shared/markdown-files.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  noteOfFamily,
  pushArguments,
} from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import {
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";
import { root, wikiFixture } from "./support/wiki.ts";

describe("family check handles per-record surface refusals without aborting", () => {
  test("duplicate record_id in enabled and disabled families with commandOwnedSections and a stored block reports record-shared while keeping other findings", async () => {
    const stateHome = newStateHome();
    const adaPath = "wiki/people/ada.md";
    const wiki = ingestionWiki({
      notes: {
        [adaPath]: noteWithSection("person_ada_example", "Fixture blocks", ""),
        "wiki/people/dup-one.md": noteWithSection(
          "person_dup_enabled",
          "Fixture blocks",
          "",
          "Dup One",
        ),
        "wiki/people/dup-two.md": noteWithSection(
          "person_dup_enabled",
          "Fixture blocks",
          "",
          "Dup Two",
        ),
        "wiki/projects/dup-one.md": noteOfFamily(
          "project",
          "project_dup_disabled",
          "Project One",
        ),
        "wiki/projects/dup-two.md": noteOfFamily(
          "project",
          "project_dup_disabled",
          "Project Two",
        ),
      },
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: ["Fixture blocks"],
    });

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: "### 2027-03 March\nStored body.",
      appearance: "draft",
    });

    const fullAdaPath = join(wiki, adaPath);
    writeFileSync(
      fullAdaPath,
      readFileSync(fullAdaPath, "utf8").replace("Stored body.", "Edited body."),
    );

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const sharedFindings = findings.filter(
      (finding) =>
        finding.check === "surface" && finding.kind === "record-shared",
    );
    expect(sharedFindings.map((finding) => finding.path)).toEqual([
      "person_dup_enabled",
      "project_dup_disabled",
    ]);
    expect(
      findings.some(
        (finding) =>
          finding.check === "seal" &&
          finding.kind === "seal-broken" &&
          finding.path === adaPath,
      ),
    ).toBe(true);
    expect(
      findings.some((finding) => finding.kind === "duplicate-record-id"),
    ).toBe(true);
  });

  test("a whole-surface refusal with recordId null still refuses family check", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const surface = memoryNoteSurface({
      records: [],
      refusedRecords: [
        {
          recordId: null,
          fault: {
            kind: "unavailable",
            repair: "Restore the note surface before retrying.",
          },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: ["Fixture blocks"],
      noteSurface: () => surface,
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.message).toContain(
      "Note surface refused (unavailable).",
    );
    expect(run.envelope.message).toContain(
      "Restore the note surface before retrying.",
    );
  });

  test("a per-record non-ambiguous refusal still refuses family check with its repair", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const surface = memoryNoteSurface({
      records: [],
      refusedRecords: [
        {
          recordId: "person_ada_example",
          fault: {
            kind: "unavailable",
            repair: "Restore record storage before retrying.",
          },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: ["Fixture blocks"],
      noteSurface: () => surface,
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.message).toContain(
      "Note surface refused (unavailable).",
    );
    expect(run.envelope.message).toContain(
      "Restore record storage before retrying.",
    );
  });
});

describe("Obsidian surface caches filed records across reads without weakening write guards", () => {
  test("family check walks the wiki at most once through the Obsidian surface across many records and sections", async () => {
    const stateHome = newStateHome();
    const notes: Record<string, string> = {};
    for (let index = 0; index < 15; index += 1) {
      const id = `person_note_${String(index)}`;
      notes[`wiki/people/note-${String(index)}.md`] = noteWithSection(
        id,
        "Fixture blocks",
        "",
        `Person ${String(index)}`,
      );
    }
    const wiki = ingestionWiki({ notes });
    let walkCount = 0;
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: ["Fixture blocks", "Summary"],
      noteSurface: (mount) =>
        createObsidianNoteSurface(mount, {
          readRecords: (wikiRoot) => {
            walkCount += 1;
            return readRecords(wikiRoot);
          },
        }),
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(walkCount).toBe(1);
  });

  test("preflight still detects a moved record on disk even after filed records are cached", async () => {
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const surface = createObsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const read = await surface.read("person_ada_example", "Fixture blocks");
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;

    const prepared = surface.prepare({
      base: read.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "2027-03 March",
            plain: "### 2027-03 March\nBody.",
            appearance: { kind: "draft" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "v1:sha256:move-check",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    renameSync(
      join(wiki, "wiki/people/ada.md"),
      join(wiki, "wiki/people/ada-moved.md"),
    );

    const preflight = await surface.preflight(prepared.prepared);
    expect(preflight.kind).toBe("refused");
    if (preflight.kind !== "refused") return;
    expect(preflight.fault.kind).toBe("conflict");
  });
});

describe("sectionAccessFor with ingestion off refuses a broken family table without throwing", () => {
  test("symlinked, unreadable and non-UTF-8 family-table.json return unavailable refusal instead of throwing", async () => {
    const outside = wikiFixture({
      "external-table.json": '{"families":[]}\n',
    });

    const symlinkWiki = ingestionWiki();
    rmSync(join(symlinkWiki, "family-table.json"));
    symlinkSync(
      join(outside, "external-table.json"),
      join(symlinkWiki, "family-table.json"),
    );

    const nonUtf8Wiki = ingestionWiki();
    writeFileSync(
      join(nonUtf8Wiki, "family-table.json"),
      Buffer.from([0x7b, 0xff, 0xfe, 0x7d]),
    );

    const unreadableWiki = ingestionWiki();
    const unreadableTable = join(unreadableWiki, "family-table.json");
    chmodSync(unreadableTable, 0o000);

    try {
      for (const wiki of [symlinkWiki, nonUtf8Wiki, unreadableWiki]) {
        const defaultOptions: WikiCoreOptions = {
          repoRoot: root,
          environment: {},
        };
        const defaultAccess = sectionAccessFor(defaultOptions, wiki);
        const defaultRead = await readSection(
          defaultAccess,
          "person_ada_example",
          "Fixture blocks",
        );
        expect(defaultRead.kind).toBe("refused");
        if (defaultRead.kind === "refused") {
          expect(defaultRead.fault.kind).toBe("unavailable");
          expect(defaultRead.fault.repair).toContain(
            "remove or replace the named entry",
          );
        }

        const memoryOptions: WikiCoreOptions = {
          repoRoot: root,
          environment: {},
          noteSurface: () => memoryNoteSurface({ records: [] }),
        };
        const memoryAccess = sectionAccessFor(memoryOptions, wiki);
        const memoryRead = await readSection(
          memoryAccess,
          "person_ada_example",
          "Fixture blocks",
        );
        expect(memoryRead.kind).toBe("refused");
        if (memoryRead.kind === "refused") {
          expect(memoryRead.fault.kind).toBe("unavailable");
          expect(memoryRead.fault.repair).toContain(
            "remove or replace the named entry",
          );
        }
      }
    } finally {
      chmodSync(unreadableTable, 0o644);
    }
  });

  test("invalid or missing family-table.json returns a structured refusal to a custom noteSurface instead of mounting with empty families", async () => {
    const invalidWiki = ingestionWiki();
    writeFileSync(join(invalidWiki, "family-table.json"), "{invalid-json");

    const missingWiki = ingestionWiki();
    rmSync(join(missingWiki, "family-table.json"));

    for (const wiki of [invalidWiki, missingWiki]) {
      const memoryOptions: WikiCoreOptions = {
        repoRoot: root,
        environment: {},
        noteSurface: () =>
          memoryNoteSurface({
            records: [
              {
                recordId: "person_ada_example",
                family: "person",
                title: "Ada Example",
                sections: { "Fixture blocks": "" },
              },
            ],
          }),
      };
      const access = sectionAccessFor(memoryOptions, wiki);
      const read = await readSection(
        access,
        "person_ada_example",
        "Fixture blocks",
      );
      expect(read.kind).toBe("refused");
      if (read.kind === "refused") {
        expect(read.fault.kind).toBe("unavailable");
        expect(read.fault.repair).toContain("family-table.json");
      }
    }
  });
});

describe("ingestion-batch push keeps base repair wording for unreadable notes", () => {
  test("symlinked, unreadable and non-UTF-8 notes refuse push with remove or replace the named entry", async () => {
    const outside = wikiFixture({
      "outside.md": noteWithSection("person_link", "Notes", ""),
    });
    const batch = chatBatch(
      [chatItem("m-1", { record: "person_ada_example" })],
      {
        records: ["person_ada_example"],
      },
    );

    const symlinkWiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": noteWithSection(
          "person_ada_example",
          "Notes",
          "",
        ),
      },
    });
    symlinkSync(
      join(outside, "outside.md"),
      join(symlinkWiki, "wiki/people/link.md"),
    );

    const nonUtf8Wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": noteWithSection(
          "person_ada_example",
          "Notes",
          "",
        ),
      },
    });
    writeFileSync(
      join(nonUtf8Wiki, "wiki/people/bad-utf8.md"),
      Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]),
    );

    const unreadableWiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": noteWithSection(
          "person_ada_example",
          "Notes",
          "",
        ),
      },
    });
    const unreadableNote = join(unreadableWiki, "wiki/people/unreadable.md");
    writeFileSync(
      unreadableNote,
      noteWithSection("person_unreadable", "Notes", ""),
    );
    chmodSync(unreadableNote, 0o000);

    try {
      const cases = [
        { wiki: symlinkWiki, expectedPath: "wiki/people/link.md" },
        { wiki: nonUtf8Wiki, expectedPath: "wiki/people/bad-utf8.md" },
        { wiki: unreadableWiki, expectedPath: "wiki/people/unreadable.md" },
      ] as const;

      for (const testCase of cases) {
        const cli = fixtureWiki({
          environment: { XDG_STATE_HOME: newStateHome() },
          ingestion: true,
        });
        const run = await cli.inProcess(pushArguments(testCase.wiki, batch));
        expect(run.kind).toBe("envelope");
        if (run.kind !== "envelope") continue;
        expect(run.exitCode, run.envelope.message).toBe(3);
        expect(run.envelope.message).not.toContain("Note surface refused");
        expect(run.envelope.message).toContain(testCase.expectedPath);
        expect(run.envelope.message).toMatch(
          /Repair:.*remove or replace the named entry/,
        );
      }
    } finally {
      chmodSync(unreadableNote, 0o644);
    }
  });
});
