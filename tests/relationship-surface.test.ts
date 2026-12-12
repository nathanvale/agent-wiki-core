import { describe, expect, test } from "bun:test";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheck,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const cleanSurfaceRelationshipSection = [
  "### The story so far",
  "",
  "- **Next:** Walk at the park on Saturday morning. ([2026-10](#^c-2026-10))",
  "- **Watch:** Keep replies short when schedules shift. ([2026-07](#^c-2026-07))",
  "",
  "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
  "",
  "1 Oct to 20 Nov 2026 so far · 42 texts, 10 emails · no gaps · not yet approved",
  "Suggested moment: Planning the winter seed swap",
  "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
  "",
  "- Observed: We checked in twice about the winter roster.",
  "- Inferred: Short voice calls cleared up a curt text exchange.",
  "",
  "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
  "",
  "1 Jul to 30 Sep 2026 · 612 texts, 140 emails, 26 voice notes · no gaps · approved by Toxic Tom",
  "",
  "- Observed: We met twice for coffee after the August mix-up.",
  "- Owner's word: I felt calmer after naming the schedule clash.",
  "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
].join("\n");

describe("spec C check 2: hand-kept relationship section through the note surface", () => {
  test("reads hand-kept blocks and empty-heading context through the note surface with ingestion off and on", async () => {
    const cleanFileWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
        }),
      },
    });
    const faultySurfaceSection = [
      "### Side thoughts",
      "",
      "- Observed: Should not be here.",
      "",
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: The exchange felt toxic after Friday.",
      "> We should stop meeting on Sundays.",
    ].join("\n");

    const surfaceFor = (
      relationship: string,
      currentContext?: string,
    ): ReturnType<typeof memoryNoteSurface> =>
      memoryNoteSurface({
        records: [
          {
            recordId: "person_ada",
            family: "person",
            title: "Ada Mercer",
            location: { label: "wiki/people/ada-mercer.md", href: null },
            headerFields: {
              family: "person",
              title: "Ada Mercer",
              summary: "Ada coordinates community garden plots.",
              created: "2026-10-01",
              tags: ["example-wiki"],
              record_id: "person_ada",
            },
            sections: {
              Context: "Neighbour who runs the shared tool shed.",
              ...(currentContext === undefined
                ? {}
                : { "Current relationship context": currentContext }),
              Relationship: relationship,
              Evidence: "- Garden notes from October 2026.",
            },
          },
        ],
      });

    for (const ingestion of [false, true] as const) {
      const relationship = ingestion
        ? defaultCombinedRelationshipSettings
        : defaultRelationshipSettings;
      const faultyCli = fixtureWiki({
        environment: {},
        ingestion,
        relationship,
        noteSurface: () =>
          surfaceFor(
            faultySurfaceSection,
            "2026-10-12: Prefers morning walks.",
          ),
      });
      const faultyRun = await faultyCli.inProcess([
        "family",
        "check",
        "--wiki",
        cleanFileWiki,
      ]);
      expect(faultyRun.kind).toBe("envelope");
      if (faultyRun.kind !== "envelope") return;
      expect(faultyRun.exitCode, faultyRun.envelope.message).toBe(0);
      const faultyKinds = readFamilyCheckFindings(
        faultyRun.envelope.result.data,
      )
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind);
      expect(faultyKinds, `ingestion=${String(ingestion)} faulty`).toContain(
        "shape-unknown-heading",
      );
      expect(faultyKinds, `ingestion=${String(ingestion)} faulty`).toContain(
        "quote-blockquote",
      );
      expect(faultyKinds, `ingestion=${String(ingestion)} faulty`).toContain(
        "label-word",
      );
      expect(faultyKinds, `ingestion=${String(ingestion)} faulty`).toContain(
        "shape-heading-not-empty",
      );

      const cleanCli = fixtureWiki({
        environment: {},
        ingestion,
        relationship,
        noteSurface: () => surfaceFor(cleanSurfaceRelationshipSection),
      });
      const cleanRun = await cleanCli.inProcess([
        "family",
        "check",
        "--wiki",
        cleanFileWiki,
      ]);
      expect(cleanRun.kind).toBe("envelope");
      if (cleanRun.kind !== "envelope") return;
      expect(cleanRun.exitCode, cleanRun.envelope.message).toBe(0);
      const cleanKinds = readFamilyCheckFindings(cleanRun.envelope.result.data)
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind);
      expect(cleanKinds, `ingestion=${String(ingestion)} clean`).toEqual([]);
    }
  });

  test("obsidian surface omits notes without record_id from list and read, and family check reports no relationship finding for them", async () => {
    const faultySection = [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: The exchange felt toxic after Friday.",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: faultySection,
        }),
        "wiki/people/grace-no-id.md": relationshipPersonNote({
          relationship: faultySection,
        }),
      },
    });

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const listedRecordIds: string[] = [];
    for await (const entry of surface.list()) {
      if (entry.kind === "record") {
        listedRecordIds.push(entry.recordId);
      }
    }
    expect(listedRecordIds).toEqual(["person_ada"]);

    const readByPath = await surface.read(
      "wiki/people/grace-no-id.md",
      "Relationship",
    );
    expect(readByPath.kind).toBe("refused");
    if (readByPath.kind === "refused") {
      expect(readByPath.fault.kind).toBe("missing-record");
    }

    const findings = await runInProcessFamilyCheck(
      wiki,
      defaultRelationshipSettings,
    );
    const relationshipFindings = findings.filter(
      (finding) => finding.check === "relationship",
    );
    expect(
      relationshipFindings.map((finding) => `${finding.path}|${finding.kind}`),
    ).toEqual(["wiki/people/ada-mercer.md|label-word"]);
  });

  test("checks relationship sections in families outside ingestion.families without narrowing coverage", async () => {
    const multiFamilyTable = {
      ...relationshipPersonTable,
      families: [
        ...relationshipPersonTable.families,
        {
          family: "research",
          folder: "wiki/research/",
          headings: [
            { name: "Summary", hint: "Summarize findings.", optional: false },
          ],
        },
      ],
    };
    const wiki = familyWikiFixture({
      table: multiFamilyTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: [
            "### 2026-07 Q3 Jul to Sep · Summer repairs",
            "",
            "1 Jul to 30 Sep 2026 · approved by Ada",
            "",
            "- Observed: The exchange felt toxic after Friday.",
          ].join("\n"),
        }),
        "wiki/research/notes.md": [
          "---",
          "family: research",
          'title: "Field notes"',
          'summary: "Notes from the community garden survey."',
          'created: "2026-10-01"',
          "tags: [example-wiki]",
          'record_id: "research_notes"',
          "---",
          "",
          "# Field notes",
          "",
          "## Summary",
          "",
          "Garden survey completed.",
        ].join("\n"),
      },
    });

    const cli = fixtureWiki({
      environment: {},
      ingestion: true,
      ingestionFamilies: ["research"],
      relationship: defaultCombinedRelationshipSettings,
    });
    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const relationshipFindings = readFamilyCheckFindings(
      run.envelope.result.data,
    ).filter((finding) => finding.check === "relationship");
    expect(
      relationshipFindings.map((finding) => `${finding.path}|${finding.kind}`),
    ).toEqual(["wiki/people/ada-mercer.md|label-word"]);
  });
});
