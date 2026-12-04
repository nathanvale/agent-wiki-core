import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runConsumerCli,
} from "./support/family-wiki.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import {
  chapterFields,
  type RecordedBlockSpec,
} from "./support/relationship-recorded.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

function claimLineFor(word: string, claimKind: "label" | "tone"): string {
  return claimKind === "label"
    ? `- Observed: The exchange felt ${word} after Friday.`
    : `- Inferred: The Friday reply read as ${word}.`;
}

function approvedBlockFor(
  word: string,
  claimKind: "label" | "tone",
): RecordedBlockSpec {
  return {
    key: "2026-07 Q3 Jul to Sep",
    plain: [
      "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
      "",
      "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
      "",
      claimLineFor(word, claimKind),
    ].join("\n"),
    appearance: "approved",
    fields: chapterFields({
      counted: "12 texts",
      claimEvidence: "1: chat:t62-0924",
    }),
  };
}

function draftBlockFor(
  word: string,
  claimKind: "label" | "tone",
): RecordedBlockSpec {
  return {
    key: "2026-10 Q4 Oct to Dec",
    plain: [
      "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
      "",
      "1 Oct to 20 Nov 2026 so far · 12 texts · no gaps · not yet approved",
      "Suggested moment: Planning the winter seed swap",
      "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
      "",
      claimLineFor(word, claimKind),
    ].join("\n"),
    appearance: "draft",
    fields: chapterFields({
      window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
      counted: "12 texts",
      claimEvidence: "1: chat:t62-0924",
      recalledIdeas:
        "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
      approved: null,
    }),
  };
}

function briefBlockFor(word: string): RecordedBlockSpec {
  return {
    key: "The story so far",
    plain: [
      "### The story so far",
      "",
      `- **Watch:** Keep notes calm when replies feel ${word}. ([2026-07](#^c-2026-07))`,
    ].join("\n"),
    appearance: "generated",
    fields: "claim evidence 1: chapter 2026-07",
  };
}

async function setupRecordedWiki(
  blocks: readonly RecordedBlockSpec[],
  initialSettings: RelationshipSettings,
) {
  const wiki = familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({
        recordId: "person_ada",
        relationship: "",
      }),
    },
  });
  writeFileSync(
    join(wiki, "item-store-id.json"),
    JSON.stringify({ version: 1, storeId: firstStoreId }),
  );
  const stateHome = newStateHome();
  const writerCli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: initialSettings,
  });

  for (const block of blocks) {
    const argv = [
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--section",
      "Relationship",
      "--key",
      block.key,
      "--plain",
      block.plain,
      "--appearance",
      block.appearance,
      "--written-on",
      "2026-10-03T08:00:00Z",
    ];
    if (block.fields !== undefined) {
      argv.push("--fields", block.fields);
    }
    const put = await writerCli.inProcess(argv);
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

async function runCheckWithSettings(
  wiki: string,
  stateHome: string,
  settings: RelationshipSettings,
) {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: settings,
  });
  const check = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(check.kind).toBe("envelope");
  if (check.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(check.exitCode).toBe(0);
  return readFamilyCheckFindings(check.envelope.result.data);
}

describe("spec C check 8: approved chapters keep the word lists of their day", () => {
  test("after a word joins the label list, an approved chapter gives no finding while brief, draft, hand-kept and one-character-edited chapters each give one", async () => {
    const addedWord = "abrasive";
    const expandedSettings: RelationshipSettings = {
      ...defaultRelationshipSettings,
      labelWords: [...defaultRelationshipSettings.labelWords, addedWord],
    };

    const approvedWiki = await setupRecordedWiki(
      [approvedBlockFor(addedWord, "label")],
      defaultRelationshipSettings,
    );
    const approvedFindings = await runCheckWithSettings(
      approvedWiki.wiki,
      approvedWiki.stateHome,
      expandedSettings,
    );
    expect(
      approvedFindings.map((finding) => `${finding.check}|${finding.kind}`),
      "approved chapter with verified seal",
    ).toEqual([]);

    writeFileSync(
      approvedWiki.notePath,
      readFileSync(approvedWiki.notePath, "utf8").replace(
        "after Friday.",
        "after Friday!",
      ),
    );
    const editedFindings = await runCheckWithSettings(
      approvedWiki.wiki,
      approvedWiki.stateHome,
      expandedSettings,
    );
    expect(
      editedFindings.map((finding) => `${finding.check}|${finding.kind}`),
      "recorded chapter edited by one character afterwards",
    ).toEqual(["seal|seal-broken", "relationship|label-word"]);

    const briefWiki = await setupRecordedWiki(
      [briefBlockFor(addedWord), approvedBlockFor("calm", "label")],
      defaultRelationshipSettings,
    );
    expect(
      (
        await runCheckWithSettings(
          briefWiki.wiki,
          briefWiki.stateHome,
          expandedSettings,
        )
      ).map((finding) => `${finding.check}|${finding.kind}`),
      "recorded brief holding added label word",
    ).toEqual(["relationship|label-word"]);

    const draftWiki = await setupRecordedWiki(
      [draftBlockFor(addedWord, "label")],
      defaultRelationshipSettings,
    );
    expect(
      (
        await runCheckWithSettings(
          draftWiki.wiki,
          draftWiki.stateHome,
          expandedSettings,
        )
      ).map((finding) => `${finding.check}|${finding.kind}`),
      "recorded draft chapter holding added label word",
    ).toEqual(["relationship|label-word"]);

    const handKeptWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: approvedBlockFor(addedWord, "label").plain,
        }),
      },
    });
    const handKeptCli = fixtureWiki({
      environment: {},
      ingestion: false,
      relationship: expandedSettings,
    });
    const handKeptRun = await handKeptCli.inProcess([
      "family",
      "check",
      "--wiki",
      handKeptWiki,
    ]);
    expect(handKeptRun.kind).toBe("envelope");
    if (handKeptRun.kind !== "envelope") return;
    expect(handKeptRun.exitCode).toBe(0);
    expect(
      readFamilyCheckFindings(handKeptRun.envelope.result.data).map(
        (finding) => `${finding.check}|${finding.kind}`,
      ),
      "hand-kept chapter holding added label word",
    ).toEqual(["relationship|label-word"]);
  });

  test("generated matrix across added label and tone words and block states enforces word-list skipping", async () => {
    const matrix: readonly {
      readonly kind: "label" | "tone";
      readonly word: string;
      readonly expectedKind: "label-word" | "tone-unmarked";
    }[] = [
      { kind: "label", word: "abrasive", expectedKind: "label-word" },
      { kind: "label", word: "pushy", expectedKind: "label-word" },
      { kind: "tone", word: "snappy", expectedKind: "tone-unmarked" },
      { kind: "tone", word: "icy", expectedKind: "tone-unmarked" },
    ];

    for (const entry of matrix) {
      const settings: RelationshipSettings =
        entry.kind === "label"
          ? {
              ...defaultRelationshipSettings,
              labelWords: [
                ...defaultRelationshipSettings.labelWords,
                entry.word,
              ],
            }
          : {
              ...defaultRelationshipSettings,
              toneWords: [...defaultRelationshipSettings.toneWords, entry.word],
            };

      const approved = await setupRecordedWiki(
        [approvedBlockFor(entry.word, entry.kind)],
        defaultRelationshipSettings,
      );
      expect(
        (
          await runCheckWithSettings(
            approved.wiki,
            approved.stateHome,
            settings,
          )
        )
          .filter((finding) => finding.check === "relationship")
          .map((finding) => finding.kind),
        `${entry.kind} ${entry.word} | approved sealed`,
      ).toEqual([]);

      writeFileSync(
        approved.notePath,
        readFileSync(approved.notePath, "utf8").replace("Friday", "Monday"),
      );
      expect(
        (
          await runCheckWithSettings(
            approved.wiki,
            approved.stateHome,
            settings,
          )
        )
          .filter((finding) => finding.check === "relationship")
          .map((finding) => finding.kind),
        `${entry.kind} ${entry.word} | approved edited`,
      ).toEqual([entry.expectedKind]);

      const draft = await setupRecordedWiki(
        [draftBlockFor(entry.word, entry.kind)],
        defaultRelationshipSettings,
      );
      expect(
        (await runCheckWithSettings(draft.wiki, draft.stateHome, settings))
          .filter((finding) => finding.check === "relationship")
          .map((finding) => finding.kind),
        `${entry.kind} ${entry.word} | draft sealed`,
      ).toEqual([entry.expectedKind]);
    }
  });

  test(
    "real process family check skips verified approved chapters for label and tone words and catches one-character edits",
    () => {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            relationship: "",
          }),
        },
      });
      writeFileSync(
        join(wiki, "item-store-id.json"),
        JSON.stringify({ version: 1, storeId: firstStoreId }),
      );
      const stateHome = newStateHome();
      const env = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
      };

      const putApproved = runConsumerCli(
        [
          "fixture-block",
          "put",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--section",
          "Relationship",
          "--key",
          "2026-07 Q3 Jul to Sep",
          "--plain",
          [
            "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
            "",
            "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
            "",
            "- Observed: The exchange felt toxic after Friday.",
            "- Inferred: The Friday reply read as curt.",
          ].join("\n"),
          "--appearance",
          "approved",
          "--written-on",
          "2026-10-03T08:00:00Z",
          "--fields",
          chapterFields({
            counted: "12 texts",
            claimEvidence: "1: chat:t62-0924 | 2: chat:t62-1115",
          }),
        ],
        undefined,
        env,
      );
      expect(putApproved.exitCode).toBe(0);

      const cleanCheck = readFamilyCheckRun(
        runConsumerCli(["family", "check", "--wiki", wiki], undefined, env),
      );
      expect(cleanCheck.exitCode).toBe(0);
      expect(cleanCheck.findings).toEqual([]);

      const notePath = join(wiki, "wiki/people/ada-mercer.md");
      writeFileSync(
        notePath,
        readFileSync(notePath, "utf8").replace(
          "after Friday.",
          "after Friday!",
        ),
      );

      const editedCheck = readFamilyCheckRun(
        runConsumerCli(["family", "check", "--wiki", wiki], undefined, env),
      );
      expect(editedCheck.exitCode).toBe(0);
      expect(
        editedCheck.findings.map(
          (finding) => `${finding.check}|${finding.kind}`,
        ),
      ).toEqual([
        "seal|seal-broken",
        "relationship|label-word",
        "relationship|tone-unmarked",
      ]);
    },
    realProcessTimeout,
  );
});
