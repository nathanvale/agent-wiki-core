import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurfaceFactory } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { runNoteCheck } from "./support/note-check.ts";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import type { FamilyCheckFinding } from "./support/seal-check.ts";
import {
  fixedTestDay,
  independentSha256Seal,
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";
import { root, runBunEvalAsync } from "./support/wiki.ts";
import { exitCodeOf } from "./support/fixture-process.ts";

const calloutFixturePath = join(
  root,
  "tests/fixtures/obsidian-callout-note.md",
);

function sealedTextBetweenMarkers(noteText: string, key: string): string {
  const lines = noteText.split("\n");
  const start = lines.indexOf(startMarker(key));
  const end = lines.indexOf(endMarker(key), start);
  return lines.slice(start + 1, end).join("\n");
}

function foldSignIgnoredOnRead(
  surfaceFor: NoteSurfaceFactory,
): NoteSurfaceFactory {
  return (mount) => {
    const real = surfaceFor(mount);
    return {
      get profile() {
        return real.profile;
      },
      list: (options) => real.list(options),
      async read(recordId, section, options) {
        const outcome = await real.read(recordId, section, options);
        if (outcome.kind !== "read") return outcome;
        return {
          kind: "read",
          note: {
            ...outcome.note,
            blocks: outcome.note.blocks.map((block) => ({
              ...block,
              sealedText: block.sealedText.replace(/^(> \[![a-z]+\])-/, "$1"),
            })),
          },
        };
      },
      prepare: (input) => real.prepare(input),
      preflight: (prepared, signal) => real.preflight(prepared, signal),
      publish: (prepared, run) => real.publish(prepared, run),
      landed: (savedName) => real.landed(savedName),
      removeSavedFile: (savedName) => real.removeSavedFile(savedName),
    };
  };
}

async function foldedDraftFindings(
  noteSurface: NoteSurfaceFactory,
): Promise<readonly FamilyCheckFinding[]> {
  const stateHome = newStateHome();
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
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    noteSurface,
    commandOwnedSections: ["Fixture blocks"],
  });
  await putFixtureBlock(cli, wiki, {
    key: "2027-03 March",
    plain: "### 2027-03 March · draft, closes 1 Apr\nDraft notes so far.",
    appearance: "draft",
  });
  const noteFullPath = join(wiki, noteRelativePath);
  const written = readFileSync(noteFullPath, "utf8");
  writeFileSync(
    noteFullPath,
    written.replace(
      "> [!example] 2027-03 March",
      "> [!example]- 2027-03 March",
    ),
  );
  const familyRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
  if (familyRun.kind !== "envelope") return [];
  return readFamilyCheckFindings(familyRun.envelope.result.data);
}

describe("spec Z check 2 (block markers check 9): callout rendering, fixture route, family check, note check and four-callout fixture note", () => {
  test("fixture route writes command, approved and draft callouts between block markers; the seal is of the sealed text; hand-kept text stays owner text; family check and note check report zero findings", async () => {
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
      writtenOn: fixedTestDay,
      fields: "counted=2",
    });

    const afterCommandText = readFileSync(noteFullPath, "utf8");
    expect(afterCommandText).toContain(`${startMarker("Standing facts")}\n`);
    expect(afterCommandText).toMatch(
      /> \[!info\] Standing facts · written \d{1,2} [A-Z][a-z]{2} \d{4}\n>\n> - Lives in Brampton Bay\n> - Prefers oat flat white\n/,
    );
    expect(afterCommandText).toContain(
      `> - Prefers oat flat white\n${endMarker("Standing facts")}\n`,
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
      expect(entry?.seal).toBe(
        independentSha256Seal(
          sealedTextBetweenMarkers(afterCommandText, "Standing facts"),
        ),
      );
      expect(entry?.seal).not.toBe(independentSha256Seal(commandPlain));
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
      `${startMarker("2027-02 February")}\n> [!success]- 2027-02 February · Winter walk\n>\n> Walked along the river.\n\n^c-2027-02\n${endMarker("2027-02 February")}`,
    );
    expect(afterAllText).toContain(
      `${startMarker("2027-03 March")}\n> [!example] 2027-03 March · draft, closes 1 Apr\n>\n> Draft notes so far.\n\n^c-2027-03\n${endMarker("2027-03 March")}`,
    );

    const familyRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(familyRun.kind).toBe("envelope");
    if (familyRun.kind === "envelope") {
      expect(familyRun.exitCode, familyRun.envelope.message).toBe(0);
      expect(readFamilyCheckFindings(familyRun.envelope.result.data)).toEqual(
        [],
      );
    }

    const noteRun = runNoteCheck(["--wiki", wiki]);
    expect(noteRun.exitCode, noteRun.envelope.message).toBe(0);
    expect(noteRun.envelope.result.data).toMatchObject({
      findingCount: 0,
      findings: [],
    });
  });

  test("a folded draft callout is a hand edit: family check reports seal-broken for it", async () => {
    const findings = await foldedDraftFindings(obsidianNoteSurface);
    expect(
      findings.map(
        (finding) =>
          `${finding.kind}:${finding.detail.split(" changed on ")[0] ?? ""}`,
      ),
    ).toEqual(["seal-broken:2027-03 March · draft, closes 1 Apr"]);
  });

  test("spec Z check 2 negative control: a seal that ignores the fold sign reads a folded draft with no finding and fails the check", async () => {
    const findings = await foldedDraftFindings(
      foldSignIgnoredOnRead(obsidianNoteSurface),
    );
    expect(findings.some((finding) => finding.kind === "seal-broken")).toBe(
      false,
    );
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
    expect(noteRun.exitCode, noteRun.envelope.message).toBe(0);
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

describe("spec Z check 9 (block markers check 9): chapter, draft, volume, generated and command titles round-trip byte for byte", () => {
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
      `${startMarker("The story so far")}\n> [!info] The story so far · rebuilt nightly, last 30 Nov 2:15 am\n>\n> - **Next:** Coffee on Sunday ([2027-03](#^c-2027-03)).\n${endMarker("The story so far")}\n\n${startMarker("Standing facts")}\n> [!info] Standing facts · written 30 Nov 2026\n>\n> - Prefers oat flat white.\n${endMarker("Standing facts")}`,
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

describe("command callout written date (#406)", () => {
  test("an instant written date with no declared time zone renders its UTC day whatever the machine zone, and the declared zone moves it to the next day", async () => {
    const machineZone = "Pacific/Kiritimati";
    const script = [
      `import { renderCalloutBlock } from ${JSON.stringify(join(root, "src/note-surface/obsidian-callout.ts"))};`,
      `import { normalizePlainBlock } from ${JSON.stringify(join(root, "src/note-surface/rules.ts"))};`,
      `const plain = normalizePlainBlock("### Standing facts\\n- Prefers oat flat white.");`,
      `const appearance = { kind: "command", writtenOn: "2026-11-30T15:15:00Z" };`,
      `process.stdout.write(JSON.stringify({`,
      `  machineZone: Intl.DateTimeFormat().resolvedOptions().timeZone,`,
      `  machineDay: new Date("2026-11-30T15:15:00Z").getDate(),`,
      `  undeclared: renderCalloutBlock("Standing facts", plain, appearance).split("\\n")[0],`,
      `  declared: renderCalloutBlock("Standing facts", plain, appearance, "Australia/Melbourne").split("\\n")[0],`,
      `}));`,
    ].join("\n");
    const run = await runBunEvalAsync(script, {
      extraEnv: { TZ: machineZone },
    });
    expect(run).toMatchObject({ kind: "exited" });
    expect(exitCodeOf(run, "callout eval"), `${run.stderr}${run.stdout}`).toBe(
      0,
    );
    expect(run.stderr).toBe("");
    const rendered: unknown = JSON.parse(run.stdout);
    expect(rendered).toEqual({
      machineZone,
      machineDay: 1,
      undeclared: "> [!info] Standing facts · written 30 Nov 2026",
      declared: "> [!info] Standing facts · written 1 Dec 2026",
    });
  });
});

describe("a direct mount with an invalid time zone (#406)", () => {
  test("prepare refuses a command block, naming the invalid zone as the cause with a Repair line, instead of throwing", async () => {
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
      timeZone: "Bogus/Zone",
    });
    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const prepared = surface.prepare({
      base: base.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "Standing facts",
            plain: "### Standing facts\n- Prefers oat flat white.",
            appearance: {
              kind: "command",
              writtenOn: "2026-11-30T15:15:00Z",
            },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "invalid-time-zone",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });

    expect(prepared.kind).toBe("refused");
    if (prepared.kind !== "refused") return;
    expect(prepared.fault.kind).toBe("invalid-edit");
    expect(prepared.fault.repair).toContain('"Bogus/Zone"');
    expect(prepared.fault.repair).toMatch(/Repair: /);
  });
});
