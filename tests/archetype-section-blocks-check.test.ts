import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  pushAprilChatBatch,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import {
  buildDraftSection,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  blockPutArgv,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const fixedClock = "2026-07-02T10:00:00Z";

function makeArchetypesTableJson(sectionTitle: string): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      alpha: {
        version: 1,
        about: "First test archetype.",
        privacyLevel: "normal",
        sections: [
          {
            id: "shared-ledger",
            title: sectionTitle,
            columns: ["Item", "Last checked"],
          },
        ],
        kinds: [],
        questions: [],
      },
    },
  });
}

function makeCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "quarterly",
      clock: () => new Date(fixedClock),
    },
  });
}

function addArchetypesHeader(wiki: string, names: readonly string[]): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  const block = names.map((name) => `  - ${name}`).join("\n");
  writeFileSync(
    notePath,
    noteText.replace(
      /record_id: "?person_ada"?\n/,
      (matched) => `${matched}archetypes:\n${block}\n`,
    ),
    "utf8",
  );
}

function writeLogRows(wiki: string, rows: readonly string[]): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

describe("spec L ticket 4: contact redaction, invalid table scoping, and padded section titles", () => {
  test("never echoes contact-valued source locators in locator-not-held findings", async () => {
    const privateEmail = "secret-neighbour@example.test";
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ relationship: "" }),
    });
    writeFileSync(
      join(wiki, "archetypes.json"),
      makeArchetypesTableJson("Shared ledger"),
      "utf8",
    );
    addArchetypesHeader(wiki, ["alpha"]);
    const cli = makeCli(newStateHome());
    await pushAprilChatBatch(cli, wiki);

    const draftPath = writeDraftFile(
      buildDraftSection([
        [
          "### Shared ledger",
          "",
          "| Item | Last checked | Evidence |",
          "| --- | --- | --- |",
          `| Gate key | 2026-04-10 | mail:${privateEmail} |`,
        ].join("\n"),
      ]),
    );
    const audit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    const locatorFindings = audit.findings.filter(
      (item) => item.kind === "locator-not-held",
    );
    const allDetails = audit.findings.map((item) => item.detail).join("\n");

    expect(audit.status).toBe("findings");
    expect(locatorFindings.length).toBe(1);
    expect(locatorFindings[0]?.detail).toContain("contact value");
    expect(allDetails).not.toContain(privateEmail);

    const applyRefused = await runChapterApplyInProcess(cli, wiki, draftPath);
    expect(applyRefused.exitCode, applyRefused.envelope.message).toBe(3);
    expect(JSON.stringify(applyRefused.envelope)).not.toContain(privateEmail);
  });

  test("invalid archetypes.json still reports shape-unknown-heading on notes that name no archetypes", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), "{ invalid json", "utf8");
    const cli = makeCli(stateHome);
    const surprisePlain = [
      "### Surprise",
      "",
      "| Item | Value | Evidence |",
      "| --- | --- | --- |",
      "| Unrelated | text | mail:1 |",
    ].join("\n");
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "Surprise",
        plain: surprisePlain,
        appearance: "command",
        fields: "claim evidence none",
      }),
    );
    expect(put.kind).toBe("envelope");

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    const allFindings = readFamilyCheckFindings(checkRun.envelope.result.data);
    const relKinds = allFindings
      .filter((item) => item.check === "relationship")
      .map((item) => item.kind);
    expect(
      allFindings.filter((item) => item.check === "archetype").length,
    ).toBeGreaterThan(0);
    expect(relKinds).toContain("shape-unknown-heading");
  });

  test("padded composed section title matches trimmed Markdown headings in family check and draft-audit", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(
      join(wiki, "archetypes.json"),
      makeArchetypesTableJson(" Shared ledger "),
      "utf8",
    );
    addArchetypesHeader(wiki, ["alpha"]);
    writeLogRows(wiki, [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tTrimmed the shared hedge.\t2026-04-10\tchat:1\t-\t-\tnormal\t-",
      "L2\t2026-04-12\t2026-W15\tperson_ada\thealth\tPrivate clinic follow-up.\t2026-04-12\tchat:2\t-\t-\thigh\t-",
    ]);
    const cli = makeCli(stateHome);
    const sharedBoxPlain = [
      "### Shared ledger",
      "",
      "| Item | Last checked | Evidence |",
      "| --- | --- | --- |",
      "| Hedge trim | 2026-04-10 | log L1 |",
    ].join("\n");
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "Shared ledger",
        plain: sharedBoxPlain,
        appearance: "command",
        fields: "claim evidence none",
      }),
    );
    expect(put.kind).toBe("envelope");

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    const relFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    ).filter((item) => item.check === "relationship");
    expect(relFindings).toEqual([]);

    const highDraft = writeDraftFile(
      buildDraftSection([
        [
          "### Shared ledger",
          "",
          "| Item | Last checked | Evidence |",
          "| --- | --- | --- |",
          "| Clinic check | 2026-04-12 | log L2 |",
        ].join("\n"),
      ]),
    );
    const highAudit = await runChapterPlanDraftInProcess(cli, wiki, highDraft);
    expect(highAudit.status).toBe("findings");
    expect(highAudit.findings.map((item) => item.kind)).toEqual([
      "fact-privacy-exceeds-note",
    ]);

    const unheldDraft = writeDraftFile(
      buildDraftSection([
        [
          "### Shared ledger",
          "",
          "| Item | Last checked | Evidence |",
          "| --- | --- | --- |",
          "| Hedge trim | 2026-04-10 | chat:not-held-999 |",
        ].join("\n"),
      ]),
    );
    const unheldAudit = await runChapterPlanDraftInProcess(
      cli,
      wiki,
      unheldDraft,
    );
    expect(unheldAudit.status).toBe("findings");
    expect(unheldAudit.findings.map((item) => item.kind)).toEqual([
      "locator-not-held",
    ]);
  });
});
