import { afterEach, describe, expect, test, setSystemTime } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { obsidianNoteSurface, readSection } from "agent-wiki-core/notes";
import {
  publishEdit,
  setupObsidianFixtureWiki,
} from "./support/obsidian-note-surface.ts";
import {
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";

afterEach(() => {
  setSystemTime();
});

describe("PR 180: Obsidian callout detection, preservation, and title note instants", () => {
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

    const { wiki, cli } = setupObsidianFixtureWiki(sectionBody);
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
    for (const key of ["2027-02 February", "2027-03 March", "2026"]) {
      expect(
        readPresentation.some((finding) =>
          finding.detail.includes(`Block "${key}":`),
        ),
      ).toBe(true);
    }

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    const checkPresentation = readFamilyCheckFindings(
      run.envelope.result.data,
    ).filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(checkPresentation).toHaveLength(3);
    for (const key of ["2027-02 February", "2027-03 March", "2026"]) {
      expect(
        checkPresentation.some((item) =>
          item.detail.includes(`Block "${key}":`),
        ),
      ).toBe(true);
    }
  });

  test("item 2: nested callouts at any depth including inside list items are presentation findings with plain: null while fenced callout syntax is allowed", async () => {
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
      "> [!info] List nested · written 30 Nov 2026",
      ">",
      "> - > [!tip] Nested inside list item",
      ">   > Nested list body.",
      "",
      "> [!info] Fenced example · written 30 Nov 2026",
      ">",
      "> ```markdown",
      "> > [!note] Inside code fence",
      "> ```",
    ].join("\n");

    const { wiki, cli } = setupObsidianFixtureWiki(sectionBody);
    const readOutcome = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readOutcome.kind).toBe("read");
    if (readOutcome.kind !== "read") return;

    for (const key of ["Depth two", "Depth three", "List nested"]) {
      const block = readOutcome.section.note.blocks.find(
        (item) => item.key === key,
      );
      expect(block?.plain).toBeNull();
      expect(block?.appearance.kind).toBe("malformed");
    }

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
    expect(presentation).toHaveLength(3);
    for (const key of ["Depth two", "Depth three", "List nested"]) {
      expect(
        presentation.some((item) => item.detail.includes(`Block "${key}":`)),
      ).toBe(true);
    }
  });

  test("item 3: unquoted text after a blank line is a separate paragraph while removed quote separators and joining preceding text are presentation findings with plain: null", async () => {
    setSystemTime(new Date("2026-11-30T10:00:00Z"));
    const sectionBody = [
      "Opening text without blank line.",
      "> [!info] Joined before · written 30 Nov 2026",
      ">",
      "> Preceded by text.",
      "",
      "> [!info] Separate below · written 30 Nov 2026",
      ">",
      "> First paragraph inside callout.",
      "",
      "Unquoted paragraph after blank line.",
    ].join("\n");

    const { wiki, noteFullPath, cli } = setupObsidianFixtureWiki(sectionBody);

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

    const separateBelow = readOutcome.section.note.blocks.find(
      (item) => item.key === "Separate below",
    );
    expect(separateBelow?.plain).toBe(
      "### Separate below\nFirst paragraph inside callout.",
    );

    for (const key of ["Joined before", "Standing facts"]) {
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
    expect(presentation).toHaveLength(2);
    expect(
      presentation.some((item) =>
        item.detail.includes('Block "Joined before":'),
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

    const { wiki, cli } = setupObsidianFixtureWiki(sectionBody);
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

  test("item 5: put refuses a non-whole half-wrapped block without touching the note, and replaces a whole block while preserving following paragraphs", async () => {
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

    const { wiki, noteFullPath } = setupObsidianFixtureWiki(sectionBody);
    const beforeText = readFileSync(noteFullPath, "utf8");
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const immediateRefusal = surface.prepare({
      base: base.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "Immediate tail",
            plain: "### Immediate tail\n- Rewritten inside",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
        ...base.note.blocks
          .filter((block) => block.key !== "Immediate tail")
          .map((block) => ({ kind: "keep", block }) as const),
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "item-5-refuse-non-whole",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(immediateRefusal.kind).toBe("refused");
    if (immediateRefusal.kind === "refused") {
      expect(immediateRefusal.fault.kind).toBe("invalid-edit");
      expect(immediateRefusal.fault.repair).toContain("Immediate tail");
    }
    expect(readFileSync(noteFullPath, "utf8")).toBe(beforeText);

    const { published } = await publishEdit(
      surface,
      base.note,
      base.note.blocks.map((block) =>
        block.key === "Spaced tail"
          ? {
              kind: "put" as const,
              block: {
                key: "Spaced tail",
                plain: "### Spaced tail\n- Rewritten spaced",
                appearance: {
                  kind: "command" as const,
                  writtenOn: "2026-12-01",
                },
              },
            }
          : { kind: "keep" as const, block },
      ),
      "item-5-preserve-person-lines",
    );
    expect(published.kind).toBe("written");

    const afterText = readFileSync(noteFullPath, "utf8");
    expect(afterText).toContain("- Person line right after callout");
    expect(afterText).toContain("Person paragraph after blank line.");
    expect(afterText).toContain("> - Rewritten spaced");
  });

  test("item 6: real fixture-block put agrees on title notes across +11:00, -05:00 and Z offsets, flags stale title notes, and refuses impossible dates", async () => {
    setSystemTime(new Date("2026-11-30T15:15:00Z"));
    const { wiki, noteFullPath, cli } = setupObsidianFixtureWiki("");

    await putFixtureBlock(cli, wiki, {
      key: "Command plus eleven",
      plain: "### Command plus eleven\n- Offset +11:00",
      appearance: "command",
      writtenOn: "2026-12-01T02:15:00+11:00",
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "Command minus five",
      plain: "### Command minus five\n- Offset -05:00",
      appearance: "command",
      writtenOn: "2026-11-30T10:15:00-05:00",
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "Generated plus eleven",
      plain: "### Generated plus eleven\n- Coffee on Sunday",
      appearance: "generated",
      writtenOn: "2026-12-01T02:15:00+11:00",
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "Generated utc",
      plain: "### Generated utc\n- Tea on Monday",
      appearance: "generated",
      writtenOn: "2026-11-30T15:15:00Z",
      fields: "counted=1",
    });

    const cleanRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanRun.kind).toBe("envelope");
    if (cleanRun.kind !== "envelope") return;
    expect(readFamilyCheckFindings(cleanRun.envelope.result.data)).toEqual([]);

    const writtenNote = readFileSync(noteFullPath, "utf8");
    expect(writtenNote).toContain(
      "> [!info] Generated plus eleven · rebuilt nightly, last 30 Nov 3:15 pm",
    );

    writeFileSync(
      noteFullPath,
      writtenNote.replace("30 Nov 3:15 pm", "29 Nov 3:15 pm"),
      "utf8",
    );
    const staleRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(staleRun.kind).toBe("envelope");
    if (staleRun.kind !== "envelope") return;
    const staleFindings = readFamilyCheckFindings(
      staleRun.envelope.result.data,
    ).filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(staleFindings).toHaveLength(1);
    expect(staleFindings[0]?.detail).toContain("Generated plus eleven");

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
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
