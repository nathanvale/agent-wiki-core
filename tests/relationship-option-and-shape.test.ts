import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { wikiCoreFor } from "agent-wiki-core/commands";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import type { Check } from "agent-wiki-core/family";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { parseJson, readObject } from "./support/json.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheck,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { commandTimeoutMilliseconds, root } from "./support/wiki.ts";

describe("spec C check 2: generated chapter title and summary line grammar", () => {
  test("generated valid and invalid chapter titles and summary lines obey the section grammar", async () => {
    const validTitles = [
      "2026-01 January · Starting fresh",
      "2026-02 February · Quiet weeks",
      "2026-03 March · Spring walks",
      "2026-04 April · Garden prep",
      "2026-05 May · Long talks",
      "2026-06 June · Summer plans",
      "2026-07 July · Midyear check",
      "2026-08 August · Coast trip",
      "2026-09 September · Harvest dinners",
      "2026-10 October · Autumn rhythm",
      "2026-11 November · Cold mornings",
      "2026-12 December · Year end",
      "2026-01 Q1 Jan to Mar · Winter cadence",
      "2026-04 Q2 Apr to Jun · Spring cadence",
      "2026-07 Q3 Jul to Sep · Summer cadence",
      "2026-10 Q4 Oct to Dec · Autumn cadence",
    ];
    const invalidTitles = [
      "2026-01 February · Wrong month name",
      "2026-02 Q1 Jan to Mar · Wrong quarter key",
      "2026-07 Q3 Jul to Sep · Two · separators",
      "2026-07 Q3 Jul to Sep · lower start",
      "2026-07 Q3 Jul to Sep · ",
      "2026-13 January · Invalid month",
    ];
    const validSummaries = [
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "1 Dec 2025 to 31 Jan 2026 · approved by Ada",
      "1 Jul to 30 Sep 2026 · no messages · no gaps · approved by Ada",
      "1 Jul to 30 Sep 2026 · 1 text · 1 gap · approved by Ada",
      "1 Jul to 30 Sep 2026 · 10 emails, 10 texts · 2 gaps · approved by Ada",
      "1 Jul to 30 Sep 2026 · 30 texts, 20 emails, 10 voice notes and 5 other · no gaps · approved by Ada",
    ];
    const invalidSummaries = [
      "01 Jul to 30 Sep 2026 · approved by Ada",
      "1 Jul 2026 to 30 Sep 2026 · approved by Ada",
      "31 Feb to 1 Mar 2026 · approved by Ada",
      "1 Jul to 30 Sep 2026 · 10 texts, 20 emails · no gaps · approved by Ada",
      "1 Jul to 30 Sep 2026 · 10 texts · approved by Ada",
      "1 Jul to 30 Sep 2026 · 10 texts · 0 gaps · approved by Ada",
      "1 Jul to 30 Sep 2026 · 10 texts · 1 gaps · approved by Ada",
      "1 Jul to 30 Sep 2026 · not yet approved",
      "1 Jul to 30 Sep 2026 so far · approved by Ada",
      "_1 Jul to 30 Sep 2026 · approved by Ada_",
    ];

    for (const title of validTitles) {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            relationship: [
              `### ${title}`,
              "",
              "1 Jul to 30 Sep 2026 · approved by Ada",
              "",
              "- Observed: Steady check-ins.",
            ].join("\n"),
          }),
        },
      });
      const findings = await runInProcessFamilyCheck(
        wiki,
        defaultRelationshipSettings,
      );
      expect(findings, `valid title: ${title}`).toEqual([]);
    }

    for (const title of invalidTitles) {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            relationship: [
              `### ${title}`,
              "",
              "1 Jul to 30 Sep 2026 · approved by Ada",
              "",
              "- Observed: Steady check-ins.",
            ].join("\n"),
          }),
        },
      });
      const findings = await runInProcessFamilyCheck(
        wiki,
        defaultRelationshipSettings,
      );
      expect(
        findings.some(
          (finding) =>
            finding.check === "relationship" &&
            finding.kind === "shape-chapter-title",
        ),
        `invalid title: ${title}`,
      ).toBe(true);
    }

    for (const summary of validSummaries) {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            relationship: [
              "### 2026-07 Q3 Jul to Sep · Summer cadence",
              "",
              summary,
              "",
              "- Observed: Steady check-ins.",
            ].join("\n"),
          }),
        },
      });
      const findings = await runInProcessFamilyCheck(
        wiki,
        defaultRelationshipSettings,
      );
      expect(findings, `valid summary: ${summary}`).toEqual([]);
    }

    for (const summary of invalidSummaries) {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            relationship: [
              "### 2026-07 Q3 Jul to Sep · Summer cadence",
              "",
              summary,
              "",
              "- Observed: Steady check-ins.",
            ].join("\n"),
          }),
        },
      });
      const findings = await runInProcessFamilyCheck(
        wiki,
        defaultRelationshipSettings,
      );
      expect(
        findings.some(
          (finding) =>
            finding.check === "relationship" &&
            finding.kind === "shape-summary-line",
        ),
        `invalid summary: ${summary}`,
      ).toBe(true);
    }
  });

  test("reports unknown heading and still checks label, quote and shape under deeper headings on both surfaces", async () => {
    const deeperHeadings = [
      "#### Aside",
      "##### Sub-aside",
      "###### Deep aside",
    ] as const;

    for (const heading of deeperHeadings) {
      const sectionWithDeeperHeading = [
        "### 2026-07 Q3 Jul to Sep · Summer repairs",
        "",
        "1 Jul to 30 Sep 2026 · approved by Ada",
        "",
        "- Observed: We met twice.",
        "",
        heading,
        "",
        "- Observed: The exchange felt toxic.",
        "> We should stop meeting on Sundays.",
        '- Observed: She wrote "please never text me" on Monday.',
        "```text",
        "raw notes",
        "```",
      ].join("\n");

      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            relationship: sectionWithDeeperHeading,
          }),
        },
      });
      const obsidianKinds = (
        await runInProcessFamilyCheck(wiki, defaultRelationshipSettings)
      )
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind);
      for (const expectedKind of [
        "shape-unknown-heading",
        "label-word",
        "quote-blockquote",
        "quote-run",
        "shape-fenced-block",
      ]) {
        expect(obsidianKinds, `obsidian ${heading}`).toContain(expectedKind);
      }

      const memoryCli = fixtureWiki({
        environment: {},
        ingestion: false,
        relationship: defaultRelationshipSettings,
        noteSurface: () =>
          memoryNoteSurface({
            records: [
              {
                recordId: "person_ada",
                family: "person",
                title: "Ada Mercer",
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
                  Relationship: sectionWithDeeperHeading,
                  Evidence: "- Garden notes from October 2026.",
                },
              },
            ],
          }),
      });
      const memoryRun = await memoryCli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(memoryRun.kind).toBe("envelope");
      if (memoryRun.kind !== "envelope") return;
      expect(memoryRun.exitCode).toBe(0);
      const memoryKinds = readFamilyCheckFindings(
        memoryRun.envelope.result.data,
      )
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind);
      for (const expectedKind of [
        "shape-unknown-heading",
        "label-word",
        "quote-blockquote",
        "quote-run",
        "shape-fenced-block",
      ]) {
        expect(memoryKinds, `memory ${heading}`).toContain(expectedKind);
      }
    }
  });
});

describe("spec C check 7: relationship option on/off equality, --help, public surface and Check type", () => {
  test("on a wiki with no relationship section, family check findings and --help are identical with relationship on and off", async () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          currentContext: "2026-10-12: Prefers morning walks.",
          relationship:
            "<!-- Describe what happens between you, never the person. Omit this section if empty. -->",
        }),
      },
    });

    const offFindings = await runInProcessFamilyCheck(wiki);
    const onFindings = await runInProcessFamilyCheck(
      wiki,
      defaultRelationshipSettings,
    );
    expect(onFindings).toEqual(offFindings);
    expect(onFindings).toEqual([]);

    const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
    const helpOff = Bun.spawnSync(
      [process.execPath, "run", consumerCliPath, "--help"],
      {
        cwd: root,
        env: { ...process.env, FIXTURE_WIKI_RELATIONSHIP: "off" },
        stdout: "pipe",
        stderr: "pipe",
        timeout: commandTimeoutMilliseconds,
        killSignal: "SIGKILL",
      },
    );
    const helpOn = Bun.spawnSync(
      [process.execPath, "run", consumerCliPath, "--help"],
      {
        cwd: root,
        env: { ...process.env, FIXTURE_WIKI_RELATIONSHIP: "on" },
        stdout: "pipe",
        stderr: "pipe",
        timeout: commandTimeoutMilliseconds,
        killSignal: "SIGKILL",
      },
    );
    expect(helpOff.exitCode).toBe(0);
    expect(helpOn.exitCode).toBe(0);
    expect(helpOn.stdout.toString()).toBe(helpOff.stdout.toString());
  });

  test("on a wiki with a relationship section, switching relationship on adds only relationship findings", async () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          extraContext: "Carries WIKI_RULE_MARKER in context.",
          relationship: [
            "### 2026-07 Q3 Jul to Sep · Summer repairs",
            "",
            "1 Jul to 30 Sep 2026 · approved by Ada",
            "",
            "- Observed: The exchange felt toxic.",
          ].join("\n"),
        }),
      },
    });

    const offFindings = await runInProcessFamilyCheck(wiki);
    const onFindings = await runInProcessFamilyCheck(
      wiki,
      defaultRelationshipSettings,
    );

    expect(offFindings.map((finding) => finding.check)).toEqual(["wiki-rule"]);
    expect(
      onFindings.filter((finding) => finding.check !== "relationship"),
    ).toEqual([...offFindings]);
    expect(
      onFindings
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind),
    ).toEqual(["label-word"]);
  });

  test("public-surface.json lists RelationshipSettings on ./commands with no relationship export entry and Check accepts relationship", () => {
    const surface = readObject(
      parseJson(
        readFileSync(join(root, "public-surface.json"), "utf8"),
        "public-surface.json",
      ),
      "public-surface.json",
      (record) => record,
    );
    const exportsRecord = readObject(
      surface["exports"],
      "public-surface.json.exports",
      (record) => record,
    );
    expect(Object.keys(exportsRecord)).not.toContain("./relationship");
    const commandsExports = readObject(
      exportsRecord["./commands"],
      "public-surface.json.exports['./commands']",
      (record) => record,
    );
    expect(commandsExports["RelationshipSettings"]).toBe("type");

    const relationshipCheck: Check = "relationship";
    expect(relationshipCheck).toBe("relationship");
  });
});

describe("spec C check 8: wikiCoreFor relationship settings validation", () => {
  test("throws with cause and Repair for blank heading, blank word, blank source, or invalid written source name shape", () => {
    const invalidSettingsCases: readonly {
      readonly name: string;
      readonly settings: RelationshipSettings;
      readonly expectedPattern: RegExp;
    }[] = [
      {
        name: "empty sectionHeading",
        settings: { ...defaultRelationshipSettings, sectionHeading: "" },
        expectedPattern: /heading.*Repair:/is,
      },
      {
        name: "whitespace sectionHeading",
        settings: { ...defaultRelationshipSettings, sectionHeading: "   " },
        expectedPattern: /heading.*Repair:/is,
      },
      {
        name: "blank emptyHeadings entry",
        settings: {
          ...defaultRelationshipSettings,
          emptyHeadings: ["Current relationship context", "  "],
        },
        expectedPattern: /heading.*Repair:/is,
      },
      {
        name: "blank labelWords entry",
        settings: {
          ...defaultRelationshipSettings,
          labelWords: ["toxic", ""],
        },
        expectedPattern: /word.*Repair:/is,
      },
      {
        name: "blank toneWords entry",
        settings: {
          ...defaultRelationshipSettings,
          toneWords: ["curt", " \t "],
        },
        expectedPattern: /word.*Repair:/is,
      },
      {
        name: "blank writtenSources entry",
        settings: {
          ...defaultRelationshipSettings,
          writtenSources: ["chat", ""],
        },
        expectedPattern: /source.*Repair:/is,
      },
      {
        name: "uppercase writtenSources entry",
        settings: {
          ...defaultRelationshipSettings,
          writtenSources: ["Chat"],
        },
        expectedPattern: /name shape.*Repair:/is,
      },
      {
        name: "digit-leading writtenSources entry",
        settings: {
          ...defaultRelationshipSettings,
          writtenSources: ["1chat"],
        },
        expectedPattern: /name shape.*Repair:/is,
      },
      {
        name: "underscore writtenSources entry",
        settings: {
          ...defaultRelationshipSettings,
          writtenSources: ["chat_app"],
        },
        expectedPattern: /name shape.*Repair:/is,
      },
      {
        name: "space in writtenSources entry",
        settings: {
          ...defaultRelationshipSettings,
          writtenSources: ["chat app"],
        },
        expectedPattern: /name shape.*Repair:/is,
      },
    ];

    for (const testCase of invalidSettingsCases) {
      expect(
        () =>
          wikiCoreFor("example-wiki", {
            repoRoot: root,
            environment: {},
            relationship: testCase.settings,
          }),
        testCase.name,
      ).toThrow(testCase.expectedPattern);
    }

    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        relationship: defaultRelationshipSettings,
      }),
    ).not.toThrow();
  });
});
