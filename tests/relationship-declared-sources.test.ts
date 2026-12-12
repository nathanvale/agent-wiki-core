import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity, wikiCoreFor } from "agent-wiki-core/commands";
import type {
  IngestionOption,
  RelationshipSettings,
} from "agent-wiki-core/commands";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readFamilyCheckRun, runConsumerCli } from "./support/family-wiki.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import {
  firstStoreId,
  newStateHome,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  blockPutArgv,
  chapterFields,
  draftChapterPlain,
  recordedRelationshipWiki,
  singleClaimApprovedChapterPlain,
  type RecordedBlockSpec,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

const validCombinedRelationshipSettings = defaultCombinedRelationshipSettings;

function validIngestionOption(): IngestionOption {
  const state = stateAddon({
    root: newStateHome(),
    report: stateReportIdentity("example-wiki"),
  });
  return {
    ...exampleDeclarationsOracle,
    state,
  };
}

async function setupRecordedBlocks(blocks: readonly RecordedBlockSpec[]) {
  const wiki = recordedRelationshipWiki({ relationship: "" });
  const stateHome = newStateHome();
  const writer = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: validCombinedRelationshipSettings,
  });

  for (const block of blocks) {
    const put = await writer.inProcess(blockPutArgv(wiki, block));
    expect(put.kind).toBe("envelope");
    if (put.kind !== "envelope") {
      throw new Error("Expected envelope from fixture-block put.");
    }
    expect(put.exitCode, put.envelope.message).toBe(0);
  }

  return {
    wiki,
    stateHome,
    notePath: join(wiki, "wiki/people/ada-mercer.md"),
  };
}

async function runFamilyCheckInProcess(options: {
  readonly wiki: string;
  readonly stateHome: string;
  readonly ingestion: boolean;
  readonly relationship: RelationshipSettings;
}) {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: options.stateHome },
    ingestion: options.ingestion,
    relationship: options.relationship,
  });
  const check = await cli.inProcess([
    "family",
    "check",
    "--wiki",
    options.wiki,
  ]);
  expect(check.kind).toBe("envelope");
  if (check.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(check.exitCode, check.envelope.message).toBe(0);
  return readFamilyCheckFindings(check.envelope.result.data);
}

describe("spec D check 9: wikiCoreFor settings validation and declared-source narrowing", () => {
  test("wikiCoreFor accepts settings without timeZone or reflectionSource with relationship alone, and accepts valid combined settings", () => {
    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        relationship: defaultRelationshipSettings,
      }),
    ).not.toThrow();

    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        ingestion: validIngestionOption(),
        relationship: validCombinedRelationshipSettings,
      }),
    ).not.toThrow();

    for (const timeZone of ["UTC", "Europe/Lisbon", "Australia/Sydney"]) {
      for (const chapterLength of [
        undefined,
        "monthly",
        "quarterly",
      ] as const) {
        expect(
          () =>
            wikiCoreFor("example-wiki", {
              repoRoot: root,
              environment: {},
              ingestion: validIngestionOption(),
              relationship: {
                ...validCombinedRelationshipSettings,
                timeZone,
                ...(chapterLength === undefined ? {} : { chapterLength }),
                clock: () => new Date("2026-05-15T12:00:00Z"),
              },
            }),
          `valid combined settings ${timeZone} ${String(chapterLength)}`,
        ).not.toThrow();
      }
    }
  });

  test("wikiCoreFor throws at construction for each broken guard on combined ingestion and relationship settings without reading any store", () => {
    const ingestion = validIngestionOption();

    const invalidCases: readonly {
      readonly name: string;
      readonly settings: unknown;
      readonly expectedPattern: RegExp;
    }[] = [
      {
        name: "missing timeZone with both options",
        settings: {
          ...defaultRelationshipSettings,
          reflectionSource: "reflection",
          reflectionKind: "own-words",
        },
        expectedPattern: /timeZone.*Repair:/is,
      },
      {
        name: "missing reflectionSource with both options",
        settings: {
          ...defaultRelationshipSettings,
          timeZone: "Europe/Lisbon",
          reflectionKind: "own-words",
        },
        expectedPattern: /reflectionSource.*Repair:/is,
      },
      {
        name: "fixed offset +01:00 as timeZone",
        settings: {
          ...validCombinedRelationshipSettings,
          timeZone: "+01:00",
        },
        expectedPattern: /timeZone.*Repair:/is,
      },
      {
        name: "bare abbreviation EST as timeZone",
        settings: {
          ...validCombinedRelationshipSettings,
          timeZone: "EST",
        },
        expectedPattern: /timeZone.*Repair:/is,
      },
      {
        name: "bare abbreviation GMT as timeZone",
        settings: {
          ...validCombinedRelationshipSettings,
          timeZone: "GMT",
        },
        expectedPattern: /timeZone.*Repair:/is,
      },
      {
        name: "unknown zone name as timeZone",
        settings: {
          ...validCombinedRelationshipSettings,
          timeZone: "Mars/Olympus",
        },
        expectedPattern: /timeZone.*Repair:/is,
      },
      {
        name: "undeclared written source",
        settings: {
          ...validCombinedRelationshipSettings,
          writtenSources: ["chat", "sms"],
        },
        expectedPattern: /writtenSources.*sms.*not declared.*Repair:/is,
      },
      {
        name: "undeclared reflection source",
        settings: {
          ...validCombinedRelationshipSettings,
          reflectionSource: "journal",
        },
        expectedPattern: /reflectionSource.*journal.*not declared.*Repair:/is,
      },
      {
        name: "invalid reflection source name shape",
        settings: {
          ...validCombinedRelationshipSettings,
          reflectionSource: "Reflection",
        },
        expectedPattern: /reflectionSource.*name shape.*Repair:/is,
      },
      {
        name: "unsupported chapterLength",
        settings: {
          ...validCombinedRelationshipSettings,
          chapterLength: "weekly",
        },
        expectedPattern: /chapterLength.*Repair:/is,
      },
      {
        name: "non-function clock",
        settings: {
          ...validCombinedRelationshipSettings,
          clock: "2026-05-15",
        },
        expectedPattern: /clock.*Repair:/is,
      },
    ];

    for (const testCase of invalidCases) {
      expect(() => {
        Reflect.apply(wikiCoreFor, undefined, [
          "example-wiki",
          {
            repoRoot: root,
            environment: {},
            ingestion,
            relationship: testCase.settings,
          },
        ]);
      }, testCase.name).toThrow(testCase.expectedPattern);
    }

    expect(() => {
      Reflect.apply(wikiCoreFor, undefined, [
        "example-wiki",
        {
          repoRoot: root,
          environment: {},
          relationship: {
            ...defaultRelationshipSettings,
            chapterLength: "yearly",
          },
        },
      ]);
    }, "unsupported chapterLength with relationship alone").toThrow(
      /chapterLength.*Repair:/is,
    );
  });

  test("family check keeps grammar-only locators with relationship alone and narrows declared sources with both options on", async () => {
    const retiredSourceBlock: RecordedBlockSpec = {
      key: "2026-07 Q3 Jul to Sep",
      plain: singleClaimApprovedChapterPlain,
      appearance: "approved",
      fields: chapterFields({
        counted: "12 texts",
        claimEvidence: "1: legacy-app:msg-42",
      }),
    };
    const draftRetiredSourceBlock: RecordedBlockSpec = {
      key: "2026-10 Q4 Oct to Dec",
      plain: draftChapterPlain,
      appearance: "draft",
      fields: chapterFields({
        window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
        counted: "42 texts, 10 emails",
        claimEvidence: "1: legacy-app:msg-99",
        recalledIdeas:
          "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
        approved: null,
      }),
    };
    const draftDeclaredSourceBlock: RecordedBlockSpec = {
      key: "2026-10 Q4 Oct to Dec",
      plain: draftChapterPlain,
      appearance: "draft",
      fields: chapterFields({
        window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
        counted: "42 texts, 10 emails",
        claimEvidence: "1: chat:msg-99, mail:m-12, reflection:r-1",
        recalledIdeas:
          "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
        approved: null,
      }),
    };

    const declaredDraftWiki = await setupRecordedBlocks([
      draftDeclaredSourceBlock,
    ]);
    const declaredDraftFindings = await runFamilyCheckInProcess({
      wiki: declaredDraftWiki.wiki,
      stateHome: declaredDraftWiki.stateHome,
      ingestion: true,
      relationship: validCombinedRelationshipSettings,
    });
    expect(
      declaredDraftFindings.map(
        (finding) => `${finding.check}|${finding.kind}`,
      ),
      "declared sources in draft with both options",
    ).toEqual([]);

    const retiredDraftWiki = await setupRecordedBlocks([
      draftRetiredSourceBlock,
    ]);
    const relationshipOnlyDraftFindings = await runFamilyCheckInProcess({
      wiki: retiredDraftWiki.wiki,
      stateHome: retiredDraftWiki.stateHome,
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });
    expect(
      relationshipOnlyDraftFindings.map(
        (finding) => `${finding.check}|${finding.kind}`,
      ),
      "well-formed undeclared locator in draft with relationship alone",
    ).toEqual([]);

    const bothOptionsDraftFindings = await runFamilyCheckInProcess({
      wiki: retiredDraftWiki.wiki,
      stateHome: retiredDraftWiki.stateHome,
      ingestion: true,
      relationship: validCombinedRelationshipSettings,
    });
    expect(
      bothOptionsDraftFindings.map(
        (finding) => `${finding.check}|${finding.kind}`,
      ),
      "undeclared locator in draft with both options",
    ).toEqual(["relationship|evidence-undeclared-source"]);

    const approvedRetiredWiki = await setupRecordedBlocks([retiredSourceBlock]);
    const approvedFindings = await runFamilyCheckInProcess({
      wiki: approvedRetiredWiki.wiki,
      stateHome: approvedRetiredWiki.stateHome,
      ingestion: true,
      relationship: validCombinedRelationshipSettings,
    });
    expect(
      approvedFindings.map((finding) => `${finding.check}|${finding.kind}`),
      "approved chapter with verified seal skips declared-source narrowing",
    ).toEqual([]);

    writeFileSync(
      approvedRetiredWiki.notePath,
      readFileSync(approvedRetiredWiki.notePath, "utf8").replace(
        "mix-up.",
        "mix-up!",
      ),
    );
    const brokenSealRelationshipOnly = await runFamilyCheckInProcess({
      wiki: approvedRetiredWiki.wiki,
      stateHome: approvedRetiredWiki.stateHome,
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });
    expect(
      brokenSealRelationshipOnly.map(
        (finding) => `${finding.check}|${finding.kind}`,
      ),
      "edited chapter with relationship alone does not open the item store or report store findings",
    ).toEqual([]);

    const brokenSealBothOptions = await runFamilyCheckInProcess({
      wiki: approvedRetiredWiki.wiki,
      stateHome: approvedRetiredWiki.stateHome,
      ingestion: true,
      relationship: validCombinedRelationshipSettings,
    });
    expect(
      brokenSealBothOptions.map(
        (finding) => `${finding.check}|${finding.kind}`,
      ),
      "broken-seal chapter with both options reports seal-broken and evidence-undeclared-source",
    ).toEqual(["seal|seal-broken", "relationship|evidence-undeclared-source"]);
  });

  test(
    "real process family check enforces declared-source narrowing on broken-seal recorded chapter and skips verified approved chapter",
    () => {
      const wiki = recordedRelationshipWiki({ relationship: "" });
      const stateHome = newStateHome();
      const env = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
      };

      const put = runConsumerCli(
        blockPutArgv(wiki, {
          key: "2026-07 Q3 Jul to Sep",
          plain: singleClaimApprovedChapterPlain,
          appearance: "approved",
          fields: chapterFields({
            counted: "12 texts",
            claimEvidence: "1: legacy-app:msg-42",
          }),
        }),
        undefined,
        env,
      );
      expect(put.exitCode, put.envelope.message).toBe(0);

      const cleanCheck = readFamilyCheckRun(
        runConsumerCli(["family", "check", "--wiki", wiki], undefined, env),
      );
      expect(cleanCheck.exitCode, cleanCheck.message).toBe(0);
      expect(cleanCheck.findings).toEqual([]);

      const notePath = join(wiki, "wiki/people/ada-mercer.md");
      writeFileSync(
        notePath,
        readFileSync(notePath, "utf8").replace("mix-up.", "mix-up!"),
      );

      const editedCheck = readFamilyCheckRun(
        runConsumerCli(["family", "check", "--wiki", wiki], undefined, env),
      );
      expect(editedCheck.exitCode, editedCheck.message).toBe(0);
      expect(
        editedCheck.findings.map(
          (finding) => `${finding.check}|${finding.kind}`,
        ),
      ).toEqual([
        "seal|seal-broken",
        "relationship|evidence-undeclared-source",
      ]);
    },
    realProcessTimeout,
  );

  test("family check with relationship alone never opens the item store even when the store file is corrupt", async () => {
    const wiki = recordedRelationshipWiki({
      relationship: singleClaimApprovedChapterPlain,
    });
    const stateHome = newStateHome();
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    const corruptPath = storePathIn(stateHome, firstStoreId);
    const corruptBytes = Buffer.from("not a sqlite database at all");
    writeFileSync(corruptPath, corruptBytes);

    const bothCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: validCombinedRelationshipSettings,
    });
    const bothCheck = await bothCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(bothCheck.kind).toBe("envelope");
    if (bothCheck.kind !== "envelope") {
      throw new Error("Expected envelope from family check with both options.");
    }
    expect(
      bothCheck.exitCode,
      `positive control: both options refuse corrupt store: ${bothCheck.envelope.message}`,
    ).toBe(3);

    const findings = await runFamilyCheckInProcess({
      wiki,
      stateHome,
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });
    expect(findings).toEqual([]);
    expect(readFileSync(corruptPath)).toEqual(corruptBytes);
  });
});
