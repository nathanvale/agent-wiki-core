import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wikiCoreFor } from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { surfaceRevision } from "../src/note-surface/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";
import {
  briefHeadingContextFor,
  briefHeadingFamilyFindings,
} from "../src/relationship/brief-headings/rules.ts";
import { parseRelationshipSection } from "../src/relationship/section/rules.ts";
import { blockOrderFindings } from "../src/relationship/shape/rules.ts";
import { readFamilyTable } from "../src/shared/family-table.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readObject, readString } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  addCollidingArchetypeSection,
  briefHeadingsFixtureWiki,
  briefHeadingsRelationshipSettings,
  briefHeadingsSetting,
  createBriefHeadingsFixture,
  runBriefHeadingsInProcess,
  seedBriefHeadingsEvidenceItem,
} from "./support/brief-headings-fixture.ts";
import { root } from "./support/wiki.ts";

describe("briefHeadings settings validation and context resolution", () => {
  test("wikiCoreFor refuses malformed, blank, padded, or colliding briefHeadings values", () => {
    const base = briefHeadingsRelationshipSettings();
    const invalidCases: readonly {
      readonly name: string;
      readonly briefHeadings: unknown;
    }[] = [
      { name: "array instead of object", briefHeadings: ["Before you go"] },
      { name: "null value", briefHeadings: null },
      { name: "blank key", briefHeadings: { "  ": "Before you go" } },
      { name: "padded key", briefHeadings: { " trip ": "Before you go" } },
      {
        name: "multiline key with LF",
        briefHeadings: { "trip\narchive": "Before you go" },
      },
      {
        name: "multiline key with CR",
        briefHeadings: { "trip\rarchive": "Before you go" },
      },
      { name: "non-string value", briefHeadings: { trip: 42 } },
      { name: "blank value", briefHeadings: { trip: "   " } },
      { name: "padded value", briefHeadings: { trip: " Before you go " } },
      { name: "multiline value", briefHeadings: { trip: "Before\nyou go" } },
      {
        name: "Standing facts collision",
        briefHeadings: { trip: "Standing facts" },
      },
      { name: "Plans collision", briefHeadings: { trip: "Plans" } },
      {
        name: "Superseded facts collision",
        briefHeadings: { trip: "Superseded facts" },
      },
      { name: "My notes collision", briefHeadings: { trip: "My notes" } },
      {
        name: "The story so far collision",
        briefHeadings: { trip: "The story so far" },
      },
      { name: "Coming up collision", briefHeadings: { trip: "Coming up" } },
      {
        name: "chapter heading shape",
        briefHeadings: { trip: "2026-05 May · First leg" },
      },
      {
        name: "volume heading shape",
        briefHeadings: { trip: "2025 · volume, 2 chapters · Year" },
      },
    ];

    for (const testCase of invalidCases) {
      expect(() => {
        Reflect.apply(wikiCoreFor, undefined, [
          "example-wiki",
          {
            repoRoot: root,
            environment: {},
            relationship: { ...base, briefHeadings: testCase.briefHeadings },
          },
        ]);
      }, testCase.name).toThrow(
        /Invalid relationship settings:.*briefHeadings.*Repair:/s,
      );
    }
  });

  test("wikiCoreFor rejects multiline briefHeadings keys and includes briefHeadings-specific Repair guidance", () => {
    const base = briefHeadingsRelationshipSettings();
    const repairPattern =
      /Repair:.*briefHeadings.*single-line.*unpadded.*reserved/s;
    const cases: readonly {
      readonly name: string;
      readonly briefHeadings: Readonly<Record<string, string>>;
      readonly faultPattern: RegExp;
    }[] = [
      {
        name: "multiline key with LF",
        briefHeadings: { "trip\narchive": "Before you go" },
        faultPattern:
          /Invalid relationship settings: briefHeadings family key "trip\narchive" must be a single line\./,
      },
      {
        name: "multiline key with CR",
        briefHeadings: { "trip\rarchive": "Before you go" },
        faultPattern:
          /Invalid relationship settings: briefHeadings family key "trip\rarchive" must be a single line\./,
      },
      {
        name: "padded heading value",
        briefHeadings: { trip: " Before you go " },
        faultPattern:
          /Invalid relationship settings: briefHeadings\["trip"\] must not carry surrounding whitespace\./,
      },
      {
        name: "built-in heading collision",
        briefHeadings: { trip: "Standing facts" },
        faultPattern:
          /Invalid relationship settings: briefHeadings\["trip"\] \("Standing facts"\) collides with a built-in relationship block heading\./,
      },
    ];

    for (const testCase of cases) {
      let thrown = "";
      try {
        wikiCoreFor("example-wiki", {
          repoRoot: root,
          environment: {},
          relationship: { ...base, briefHeadings: testCase.briefHeadings },
        });
      } catch (error) {
        thrown = error instanceof Error ? error.message : String(error);
      }
      expect(thrown, testCase.name).toMatch(testCase.faultPattern);
      expect(thrown, testCase.name).toMatch(repairPattern);
    }
  });

  test("briefHeadingContextFor resolves activeHeading per family and collects all reservedHeadings", () => {
    const tripContext = briefHeadingContextFor({
      briefHeadings: briefHeadingsSetting,
      familyName: "trip",
    });
    const personContext = briefHeadingContextFor({
      briefHeadings: briefHeadingsSetting,
      familyName: "person",
    });
    const defaultContext = briefHeadingContextFor({});

    expect(tripContext.activeHeading).toBe("Before you go");
    expect([...tripContext.reservedHeadings].toSorted()).toEqual([
      "Before you go",
      "The story so far",
    ]);
    expect(personContext.activeHeading).toBe("The story so far");
    expect(personContext.reservedHeadings.has("Before you go")).toBe(true);
    expect(defaultContext.activeHeading).toBe("The story so far");
    expect([...defaultContext.reservedHeadings]).toEqual(["The story so far"]);
  });

  test("parseArchetypeTable refuses an archetype section titled Before you go when reservedHeadings includes it", () => {
    const { wiki } = createBriefHeadingsFixture(
      "brief-heading-collision-unit-",
    );
    addCollidingArchetypeSection(wiki, "Before you go");
    const rawText = readFileSync(join(wiki, "archetypes.json"), "utf8");
    const { reservedHeadings } = briefHeadingContextFor({
      briefHeadings: briefHeadingsSetting,
    });

    const parsed = parseArchetypeTable({ rawText, reservedHeadings });
    expect(parsed.kind).toBe("invalid");
    if (parsed.kind === "invalid") {
      expect(parsed.findings.map((finding) => finding.kind)).toEqual([
        "section-title-conflict",
      ]);
      expect(parsed.findings[0].detail).toContain("Before you go");
    }
  });
});

describe("briefHeadings family check, section parsing, and chapter apply/evidence show", () => {
  test("family check reports brief-heading-unknown-family on file and remote surfaces", async () => {
    const { wiki, stateHome } = createBriefHeadingsFixture(
      "brief-heading-unknown-fam-",
    );
    const loadedTable = readFamilyTable(wiki);
    expect(loadedTable.ok).toBe(true);
    if (!loadedTable.ok) return;

    const directFindings = briefHeadingFamilyFindings({
      briefHeadings: { trip: "Before you go", expedition: "Field brief" },
      table: loadedTable.table,
    });
    expect(directFindings.map((finding) => finding.kind)).toEqual([
      "brief-heading-unknown-family",
    ]);

    const fileRun = await runBriefHeadingsInProcess(
      briefHeadingsFixtureWiki(stateHome, {
        relationship: {
          briefHeadings: { trip: "Before you go", expedition: "Field brief" },
        },
      }),
      ["family", "check", "--wiki", wiki, "--json"],
      "family check file",
    );
    expect(fileRun.exitCode, fileRun.parsed.message).toBe(0);
    const findings = fileRun.parsed.data?.["findings"];
    expect(Array.isArray(findings)).toBe(true);
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "family-table.json",
          check: "relationship",
          kind: "brief-heading-unknown-family",
        }),
      ]),
    );

    const remoteFixture = createBriefHeadingsFixture(
      "brief-heading-unknown-remote-",
    );
    rmSync(join(remoteFixture.wiki, "wiki"), { recursive: true, force: true });
    const remoteRun = await runBriefHeadingsInProcess(
      fixtureWiki({
        environment: { XDG_STATE_HOME: remoteFixture.stateHome },
        ingestion: true,
        ingestionFamilies: ["person", "trip"],
        relationship: briefHeadingsRelationshipSettings({
          briefHeadings: { trip: "Before you go", expedition: "Field brief" },
        }),
        noteSurface: () =>
          memoryNoteSurface({
            profile: { notes: "remote", highestLevel: "high" },
            records: [],
          }),
      }),
      ["family", "check", "--wiki", remoteFixture.wiki, "--json"],
      "family check remote",
    );
    expect(remoteRun.exitCode, remoteRun.parsed.message).toBe(0);
    expect(remoteRun.parsed.data?.["findings"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "family-table.json",
          check: "relationship",
          kind: "brief-heading-unknown-family",
        }),
      ]),
    );
  });

  test("parseRelationshipSection and blockOrderFindings honor activeHeading on trip notes", () => {
    const parsed = parseRelationshipSection(
      {
        note: {
          recordId: "trip_tasman_loop",
          section: "Relationship",
          revision: surfaceRevision(),
          location: { label: "wiki/trips/tasman-loop.md", href: null },
          context: {
            title: "Tasman Loop",
            headerFields: { family: "trip" },
            headings: [{ name: "Relationship", hasContent: true }],
          },
          blocks: [],
          unmarkedBlocks: [
            {
              plain:
                "### Standing facts\n\n| Fact | Value | Since | As of |\n| --- | --- | --- | --- |",
              line: 3,
            },
            {
              plain: "### Before you go\n\n- **Next:** Ferry at 08:15.",
              line: 7,
            },
          ],
          findings: [],
        },
        entries: new Map(),
        leftNote: [],
        pending: null,
      },
      "Relationship",
      { briefHeading: "Before you go" },
    );

    expect(parsed.blocks.map((block) => block.kind)).toEqual([
      "standing-facts",
      "brief",
    ]);
    const orderFindings = blockOrderFindings(
      parsed,
      undefined,
      "Before you go",
    );
    expect(orderFindings.map((finding) => finding.kind)).toEqual([
      "fact-table-order",
    ]);
    expect(orderFindings[0]?.detail).toContain('"Before you go"');
  });

  test("family check flags wrong-family brief heading as shape-unknown-heading", async () => {
    const { wiki, stateHome } = createBriefHeadingsFixture(
      "brief-heading-wrong-family-",
    );
    const tripNotePath = join(wiki, "wiki/trips/ridge-trail.md");
    const original = readFileSync(tripNotePath, "utf8");
    writeFileSync(
      tripNotePath,
      original.replace("### Before you go", "### The story so far"),
      "utf8",
    );

    const run = await runBriefHeadingsInProcess(
      briefHeadingsFixtureWiki(stateHome),
      ["family", "check", "--wiki", wiki, "--json"],
      "wrong brief heading check",
    );
    expect(run.exitCode, run.parsed.message).toBe(0);
    expect(run.parsed.data?.["findings"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "wiki/trips/ridge-trail.md",
          check: "relationship",
          kind: "shape-unknown-heading",
        }),
      ]),
    );
  });

  test("chapter apply writes and evidence show resolves brief 1 under Before you go on a trip note", async () => {
    const { wiki, stateHome } = createBriefHeadingsFixture(
      "brief-heading-apply-show-",
    );
    const tripNotePath = join(wiki, "wiki/trips/tasman-loop.md");
    const originalNote = readFileSync(tripNotePath, "utf8");
    writeFileSync(
      tripNotePath,
      originalNote.replace(
        /## Relationship[\s\S]*## My notes/,
        "## Relationship\n\n## My notes",
      ),
      "utf8",
    );
    await seedBriefHeadingsEvidenceItem(wiki, stateHome);
    mkdirSync(join(wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(wiki, "weekly-log", "2026.tsv"),
      `${weeklyLogHeader}\n${cleanDraftRow({
        id: "L1",
        date: "2026-05-01",
        week: "2026-W18",
        record: "trip_tasman_loop",
        kind: "commitment",
        what: "Pack the folding water bowl and vaccination card",
        event: "2026-06-05",
        evidence: "chat:ferry-1",
        refs: "-",
        archetype: "-",
        level: "normal",
      })}\n`,
      "utf8",
    );
    const app = briefHeadingsFixtureWiki(stateHome);
    const draftDir = testFolder("brief-heading-draft-");
    const draftPath = join(draftDir, "trip-draft.md");
    writeFileSync(
      draftPath,
      [
        "## Relationship",
        "",
        "### Standing facts",
        "",
        "| Fact | Value | Since | As of |",
        "| --- | --- | --- | --- |",
        "| Ferry crossing | Morning sailing departs 08:15 from Harbor Pier | 2026-03-10 | 2026-05-01 |",
        "provenance: row 1: group=situation; known-by=document; evidence=chat:ferry-1",
        "",
        "### Pet rules",
        "",
        "| Place | Rule | Evidence |",
        "| --- | --- | --- |",
        "| Harbor ferry | Dogs allowed on outer deck on short leash | chat:ferry-1 |",
        "",
      ].join("\n"),
      "utf8",
    );

    const planRun = await runBriefHeadingsInProcess(
      app,
      [
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "trip_tasman_loop",
        "--draft",
        draftPath,
        "--json",
      ],
      "trip draft plan",
    );
    expect(planRun.exitCode, planRun.parsed.message).toBe(0);
    const draft = readObject(planRun.parsed.data?.["draft"], "draft", (f) => f);
    expect(readString(draft["status"], "draft.status")).toBe(
      "awaiting-approval",
    );

    const applyRun = await runBriefHeadingsInProcess(
      app,
      [
        "chapter",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "trip_tasman_loop",
        "--draft",
        draftPath,
        "--json",
      ],
      "trip apply",
    );
    expect(applyRun.exitCode, applyRun.parsed.message).toBe(0);
    expect(applyRun.parsed.data?.["headingsWritten"]).toContain(
      "Before you go",
    );

    const showRun = await runBriefHeadingsInProcess(
      app,
      [
        "evidence",
        "show",
        "--wiki",
        wiki,
        "--record",
        "trip_tasman_loop",
        "--reference",
        "brief 2",
        "--json",
      ],
      "trip evidence show",
    );
    expect(showRun.exitCode, showRun.parsed.message).toBe(0);
    expect(showRun.parsed.data?.["kind"]).toBe("claim");
    expect(showRun.parsed.data?.["heading"]).toBe("Before you go");
  });
});
