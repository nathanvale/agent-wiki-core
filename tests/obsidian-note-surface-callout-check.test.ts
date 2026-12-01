import { afterEach, describe, expect, test, setSystemTime } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface, readSection } from "agent-wiki-core/notes";
import { commitBlockEntries } from "../src/shared/item-store/blocks.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  noteWithSection,
  publishEdit,
} from "./support/obsidian-note-surface.ts";
import {
  independentSha256Seal,
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";

const noteRelativePath = "wiki/people/ada-example.md";

afterEach(() => {
  setSystemTime();
});

function setupWikiWithSection(sectionBody: string) {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({
    notes: {
      [noteRelativePath]: noteWithSection(
        "person_ada_example",
        "Fixture blocks",
        sectionBody,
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
  return { stateHome, wiki, noteFullPath, cli };
}

describe("PR 180 round 1: Obsidian callout detection, preservation, and title note time", () => {
  test("item 1: block ID line with zero or multiple blank lines is a presentation finding through readSection and family check", async () => {
    const sectionBody = [
      "> [!success]- 2027-02 February · Zero blank lines",
      ">",
      "> Chapter body.",
      "^c-2027-02",
      "",
      "> [!example] 2027-03 March · draft, closes 1 Apr",
      ">",
      "> Draft body.",
      "",
      "",
      "^c-2027-03",
      "",
      "> [!success]- 2026 · volume, 12 chapters · Zero blank lines",
      ">",
      "> Volume body.",
      "^v-2026",
    ].join("\n");

    const { wiki, cli } = setupWikiWithSection(sectionBody);
    const readOutcome = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readOutcome.kind).toBe("read");
    if (readOutcome.kind !== "read") return;

    const readPresentation = readOutcome.section.note.findings.filter(
      (finding) => finding.kind === "presentation",
    );
    expect(readPresentation).toHaveLength(3);
    expect(
      readPresentation.some((finding) =>
        finding.detail.includes('Block "2027-02 February":'),
      ),
    ).toBe(true);
    expect(
      readPresentation.some((finding) =>
        finding.detail.includes('Block "2027-03 March":'),
      ),
    ).toBe(true);
    expect(
      readPresentation.some((finding) =>
        finding.detail.includes('Block "2026":'),
      ),
    ).toBe(true);

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    const checkPresentation = readFamilyCheckFindings(
      run.envelope.result.data,
    ).filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(checkPresentation).toHaveLength(3);
    expect(
      checkPresentation.some((item) =>
        item.detail.includes('Block "2027-02 February":'),
      ),
    ).toBe(true);
    expect(
      checkPresentation.some((item) =>
        item.detail.includes('Block "2027-03 March":'),
      ),
    ).toBe(true);
    expect(
      checkPresentation.some((item) => item.detail.includes('Block "2026":')),
    ).toBe(true);
  });

  test("item 2: nested callouts at any depth are presentation findings with plain: null while fenced callout syntax is allowed", async () => {
    const sectionBody = [
      "> [!info] Depth two · written 30 Nov 2026",
      ">",
      "> > [!note] Inner note",
      "> > Inner body.",
      "",
      "> [!info] Depth three · written 30 Nov 2026",
      ">",
      "> > > [!warning] Deep warning",
      "> > > Deep body.",
      "",
      "> [!info] Fenced example · written 30 Nov 2026",
      ">",
      "> ```markdown",
      "> > [!note] Inside code fence",
      "> ```",
    ].join("\n");

    const { wiki, cli } = setupWikiWithSection(sectionBody);
    const readOutcome = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readOutcome.kind).toBe("read");
    if (readOutcome.kind !== "read") return;

    const depthTwo = readOutcome.section.note.blocks.find(
      (block) => block.key === "Depth two",
    );
    expect(depthTwo?.plain).toBeNull();
    expect(depthTwo?.appearance.kind).toBe("malformed");

    const depthThree = readOutcome.section.note.blocks.find(
      (block) => block.key === "Depth three",
    );
    expect(depthThree?.plain).toBeNull();
    expect(depthThree?.appearance.kind).toBe("malformed");

    const fenced = readOutcome.section.note.blocks.find(
      (block) => block.key === "Fenced example",
    );
    expect(fenced?.plain).toBe(
      "### Fenced example\n```markdown\n> [!note] Inside code fence\n```",
    );

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    const presentation = readFamilyCheckFindings(
      run.envelope.result.data,
    ).filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(presentation).toHaveLength(2);
    expect(
      presentation.some((item) => item.detail.includes('Block "Depth two":')),
    ).toBe(true);
    expect(
      presentation.some((item) => item.detail.includes('Block "Depth three":')),
    ).toBe(true);
  });

  test("item 3: half-wrapped across a blank line, removed quote separators, and middle-paragraph callout inside a hand-kept block are presentation findings with plain: null", async () => {
    setSystemTime(new Date("2026-11-30T10:00:00Z"));
    const sectionBody = [
      "> [!info] Blank continuation · written 30 Nov 2026",
      ">",
      "> First paragraph inside callout.",
      "",
      "Unquoted paragraph after blank line.",
      "",
      "### Hand-kept note",
      "",
      "Opening paragraph before callout.",
      "",
      "> [!info] Middle wrapped · written 30 Nov 2026",
      ">",
      "> Wrapped middle paragraph.",
      "",
      "Closing paragraph after callout.",
    ].join("\n");

    const { wiki, noteFullPath, cli } = setupWikiWithSection(sectionBody);

    await putFixtureBlock(cli, wiki, {
      key: "Standing facts",
      plain: "### Standing facts\n- Fact one\n\n- Fact two",
      appearance: "command",
      writtenOn: "2026-11-30",
      fields: "counted=2",
    });

    const withoutSeparator = readFileSync(noteFullPath, "utf8").replace(
      "> - Fact one\n>\n> - Fact two",
      "> - Fact one\n\n> - Fact two",
    );
    writeFileSync(noteFullPath, withoutSeparator, "utf8");

    const readOutcome = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readOutcome.kind).toBe("read");
    if (readOutcome.kind !== "read") return;

    for (const key of [
      "Blank continuation",
      "Middle wrapped",
      "Standing facts",
    ]) {
      const block = readOutcome.section.note.blocks.find(
        (item) => item.key === key,
      );
      expect(block?.plain).toBeNull();
      expect(block?.appearance.kind).toBe("malformed");
    }

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const presentation = findings.filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(presentation).toHaveLength(3);
    expect(
      presentation.some((item) =>
        item.detail.includes('Block "Blank continuation":'),
      ),
    ).toBe(true);
    expect(
      presentation.some((item) =>
        item.detail.includes('Block "Middle wrapped":'),
      ),
    ).toBe(true);
    expect(
      presentation.some((item) =>
        item.detail.includes('Block "Standing facts":'),
      ),
    ).toBe(true);
    expect(
      findings.some(
        (item) =>
          item.check === "seal" &&
          item.kind === "seal-broken" &&
          item.detail.includes("Standing facts"),
      ),
    ).toBe(true);
  });

  test("item 4: disallowed callout type and in-block comment findings name their block in family check output", async () => {
    const sectionBody = [
      "> [!warning] Watch out",
      ">",
      "> Disallowed type.",
      "",
      "> [!info] Commented block · written 30 Nov 2026",
      ">",
      "> %% secret inside block %%",
    ].join("\n");

    const { wiki, cli } = setupWikiWithSection(sectionBody);
    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;

    const presentation = readFamilyCheckFindings(
      run.envelope.result.data,
    ).filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(presentation).toHaveLength(2);
    expect(
      presentation.some(
        (item) =>
          item.detail.includes('Block "Watch out":') &&
          item.detail.includes("warning"),
      ),
    ).toBe(true);
    expect(
      presentation.some(
        (item) =>
          item.detail.includes('Block "Commented block":') &&
          item.detail.includes("%%"),
      ),
    ).toBe(true);
  });

  test("item 5: put over a half-wrapped block never deletes unquoted lines a person typed after it", async () => {
    const sectionBody = [
      "> [!info] Immediate tail · written 30 Nov 2026",
      ">",
      "> - Inside callout",
      "- Person line right after callout",
      "",
      "> [!info] Spaced tail · written 30 Nov 2026",
      ">",
      "> - Inside spaced callout",
      "",
      "Person paragraph after blank line.",
    ].join("\n");

    const { wiki, noteFullPath } = setupWikiWithSection(sectionBody);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const { published } = await publishEdit(
      surface,
      base.note,
      [
        {
          kind: "put",
          block: {
            key: "Immediate tail",
            plain: "### Immediate tail\n- Rewritten inside",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
        {
          kind: "put",
          block: {
            key: "Spaced tail",
            plain: "### Spaced tail\n- Rewritten spaced",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      "item-5-preserve-person-lines",
    );
    expect(published.kind).toBe("written");

    const afterText = readFileSync(noteFullPath, "utf8");
    expect(afterText).toContain("- Person line right after callout");
    expect(afterText).toContain("Person paragraph after blank line.");
  });

  test("item 6: title note renders and checks in the written offset and refuses impossible dates or trailing garbage", async () => {
    const { stateHome, wiki, noteFullPath, cli } = setupWikiWithSection("");
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const storyPlain = "### The story so far\n- Coffee on Sunday";
    const { published } = await publishEdit(
      surface,
      base.note,
      [
        {
          kind: "put",
          block: {
            key: "The story so far",
            plain: storyPlain,
            appearance: {
              kind: "generated",
              rebuiltAt: "2026-11-30T02:15+11:00",
            },
          },
        },
      ],
      "item-6-offset-render",
    );
    expect(published.kind).toBe("written");

    const writtenNote = readFileSync(noteFullPath, "utf8");
    expect(writtenNote).toContain(
      "> [!info] The story so far · rebuilt nightly, last 30 Nov 2:15 am",
    );

    commitBlockEntries(storeSelectionIn(stateHome), {
      recordId: "person_ada_example",
      section: "Fixture blocks",
      operationId: "op-offset-check",
      route: "fixture-block put",
      writtenAt: "2026-11-30T02:15:00+11:00",
      puts: [
        {
          blockKey: "The story so far",
          seal: independentSha256Seal(storyPlain),
          fields: "counted=1",
          adapterKey: null,
          plainText: null,
        },
      ],
      resolveLeftNoteKeys: () => [],
    });

    const cleanRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanRun.kind).toBe("envelope");
    if (cleanRun.kind !== "envelope") return;
    expect(readFamilyCheckFindings(cleanRun.envelope.result.data)).toEqual([]);

    writeFileSync(
      noteFullPath,
      writtenNote.replace("30 Nov 2:15 am", "29 Nov 3:15 pm"),
      "utf8",
    );
    const utcMismatchRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(utcMismatchRun.kind).toBe("envelope");
    if (utcMismatchRun.kind !== "envelope") return;
    const mismatchFindings = readFamilyCheckFindings(
      utcMismatchRun.envelope.result.data,
    ).filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(mismatchFindings).toHaveLength(1);
    expect(mismatchFindings[0]?.detail).toContain("The story so far");

    const reread = await surface.read("person_ada_example", "Fixture blocks");
    expect(reread.kind).toBe("read");
    if (reread.kind !== "read") return;

    for (const badWrittenOn of [
      "2026-02-31",
      "31 Feb 2026",
      "2026-11-30Tgarbage",
      "2026-11-30 extra",
    ]) {
      const prepared = surface.prepare({
        base: reread.note,
        edit: [
          {
            kind: "put",
            block: {
              key: "Bad date",
              plain: "### Bad date\nBody.",
              appearance: { kind: "command", writtenOn: badWrittenOn },
            },
          },
        ],
        headerFields: [],
        privacy: "normal",
        intentKey: `bad-date-${badWrittenOn}`,
        commandIdentity: "fixture-wiki.fixture-block.put",
      });
      expect(prepared.kind).toBe("refused");
      if (prepared.kind === "refused") {
        expect(prepared.fault.kind).toBe("invalid-edit");
      }
    }
  });
});
