import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  pushAprilChatBatch,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  blockPutArgv,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const fixedClock = "2026-07-02T10:00:00Z";
const closingDay = "2026-07-02";

const archetypesTableJson = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    alpha: {
      version: 1,
      about: "First test archetype.",
      privacyLevel: "normal",
      sections: [
        {
          id: "shared-ledger",
          title: "Shared ledger",
          columns: ["Item", "Last checked"],
        },
        {
          id: "alpha-notes",
          title: "Alpha notes",
          columns: ["Topic", "Rhythm"],
        },
      ],
      kinds: [],
      questions: [],
    },
    beta: {
      version: 1,
      about: "Second test archetype.",
      privacyLevel: "normal",
      sections: [
        {
          id: "beta-notes",
          title: "Beta notes",
          columns: ["Practice", "Status"],
        },
      ],
      kinds: [],
      questions: [],
    },
    gamma: {
      version: 1,
      about: "Uncomposed test archetype.",
      privacyLevel: "normal",
      sections: [
        {
          id: "gamma-notes",
          title: "Gamma notes",
          columns: ["Signal", "Note"],
        },
      ],
      kinds: [],
      questions: [],
    },
  },
});

const sharedBoxPlain = [
  "### Shared ledger",
  "",
  "| Item | Last checked | Evidence |",
  "| --- | --- | --- |",
  "| Hedge trim | 2026-04-10 | log L1 |",
].join("\n");

const alphaBoxPlain = [
  "### Alpha notes",
  "",
  "| Topic | Rhythm | Evidence |",
  "| --- | --- | --- |",
  "| Sunday walk | weekly | log L1 |",
].join("\n");

const betaBoxPlain = [
  "### Beta notes",
  "",
  "| Practice | Status | Evidence |",
  "| --- | --- | --- |",
  "| Check-in | steady | log L1 |",
].join("\n");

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

function readApplyFindingKinds(data: unknown): readonly string[] {
  const record = readObject(data, "chapter apply data", (entry) => entry);
  return readRecordsArray(record["findings"], "apply.findings").map((item) =>
    String(item["kind"]),
  );
}

describe("spec L ticket 4: composed archetype box draft-audit, label-word, remote, and edge cases", () => {
  test("unheld source locator in a composed box gives locator-not-held in plan --draft and chapter apply, while held locator passes", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ relationship: "" }),
    });
    writeFileSync(join(wiki, "archetypes.json"), archetypesTableJson, "utf8");
    addArchetypesHeader(wiki, ["alpha"]);
    const cli = makeCli(newStateHome());
    await pushAprilChatBatch(cli, wiki);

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
    expect(unheldAudit.findings.map((f) => f.kind)).toEqual([
      "locator-not-held",
    ]);

    const applyRefused = await runChapterApplyInProcess(cli, wiki, unheldDraft);
    expect(applyRefused.exitCode, applyRefused.envelope.message).toBe(3);
    expect(applyRefused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(applyRefused.envelope.result.transactionState).toBe("unchanged");
    expect(readApplyFindingKinds(applyRefused.envelope.result.data)).toEqual([
      "locator-not-held",
    ]);

    const heldDraft = writeDraftFile(
      buildDraftSection([
        [
          "### Shared ledger",
          "",
          "| Item | Last checked | Evidence |",
          "| --- | --- | --- |",
          "| Hedge trim | 2026-04-10 | chat:1 |",
        ].join("\n"),
      ]),
    );
    const heldAudit = await runChapterPlanDraftInProcess(cli, wiki, heldDraft);
    expect(heldAudit.findings).toEqual([]);
    expect(heldAudit.status).toBe("awaiting-approval");
  });

  test("high weekly-log row in a normal note composed box gives fact-privacy-exceeds-note in plan --draft and chapter apply, while normal row passes", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ relationship: "" }),
    });
    writeFileSync(join(wiki, "archetypes.json"), archetypesTableJson, "utf8");
    addArchetypesHeader(wiki, ["alpha"]);
    writeLogRows(wiki, [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tTrimmed the shared hedge.\t2026-04-10\tchat:1\t-\t-\tnormal\t-",
      "L2\t2026-04-12\t2026-W15\tperson_ada\thealth\tPrivate clinic follow-up.\t2026-04-12\tchat:2\t-\t-\thigh\t-",
    ]);
    const cli = makeCli(newStateHome());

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
    expect(highAudit.findings.map((f) => f.kind)).toEqual([
      "fact-privacy-exceeds-note",
    ]);

    const applyRefused = await runChapterApplyInProcess(cli, wiki, highDraft);
    expect(applyRefused.exitCode, applyRefused.envelope.message).toBe(3);
    expect(applyRefused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(applyRefused.envelope.result.transactionState).toBe("unchanged");
    expect(readApplyFindingKinds(applyRefused.envelope.result.data)).toEqual([
      "fact-privacy-exceeds-note",
    ]);

    const normalDraft = writeDraftFile(
      buildDraftSection([
        [
          "### Shared ledger",
          "",
          "| Item | Last checked | Evidence |",
          "| --- | --- | --- |",
          "| Hedge trim | 2026-04-10 | log L1 |",
        ].join("\n"),
      ]),
    );
    const normalAudit = await runChapterPlanDraftInProcess(
      cli,
      wiki,
      normalDraft,
    );
    expect(normalAudit.findings).toEqual([]);
    expect(normalAudit.status).toBe("awaiting-approval");
  });

  test("label word in a composed box cell gives label-word in both family check and draft-audit", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), archetypesTableJson, "utf8");
    addArchetypesHeader(wiki, ["alpha"]);
    writeLogRows(wiki, [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tTrimmed the shared hedge.\t2026-04-10\tmail:1\t-\t-\tnormal\t-",
    ]);
    const cli = makeCli(stateHome);
    const labelBoxPlain = [
      "### Shared ledger",
      "",
      "| Item | Last checked | Evidence |",
      "| --- | --- | --- |",
      "| Flaky follow-through | 2026-04-10 | log L1 |",
    ].join("\n");
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "Shared ledger",
        plain: labelBoxPlain,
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
    ).filter((f) => f.check === "relationship");
    expect(relFindings.map((f) => f.kind)).toEqual(["label-word"]);

    const stems = await readPlanStems(cli, wiki);
    const draftPath = writeDraftFile(
      buildDraftSection([
        labelBoxPlain,
        buildChapterBlock({
          heading: `${stems.chapterKey} Q4 Oct to Dec · Quiet quarter`,
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: Checked in once during the quarter."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: log L1; approved ${closingDay} by Ada`,
        }),
      ]),
    );
    const draftAudit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    expect(draftAudit.status).toBe("findings");
    expect(draftAudit.findings.map((f) => f.kind)).toEqual(["label-word"]);
  });

  test("remote note surface reports shape-block-order for out-of-order composed boxes", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({});
    rmSync(join(wiki, "wiki"), { recursive: true, force: true });
    writeFileSync(
      join(wiki, "family-table.json"),
      JSON.stringify(relationshipPersonTable),
      "utf8",
    );
    writeFileSync(join(wiki, "archetypes.json"), archetypesTableJson, "utf8");
    writeLogRows(wiki, [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tTrimmed the shared hedge.\t2026-04-10\tmail:1\t-\t-\tnormal\t-",
    ]);
    const surface = memoryNoteSurface({
      wikiRoot: wiki,
      adapterKeys: true,
      profile: {
        surface: "remote-memory",
        notes: "remote",
        publication: "recoverable-steps",
        folding: "available",
        history: "store-only",
      },
      records: [
        {
          recordId: "person_ada",
          family: "person",
          location: { label: "Remote / Ada", href: null },
          title: "Ada Mercer",
          headerFields: {
            record_id: "person_ada",
            family: "person",
            title: "Ada Mercer",
            archetypes: ["alpha", "beta"],
          },
          sections: {
            Relationship: [
              { key: "Beta notes", plain: betaBoxPlain },
              { key: "Alpha notes", plain: alphaBoxPlain },
            ],
          },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "quarterly",
        clock: () => new Date(fixedClock),
      },
    });

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    const relFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    ).filter((f) => f.check === "relationship");
    expect(relFindings.map((f) => f.kind)).toEqual(["shape-block-order"]);
    expect(relFindings[0]?.detail).toContain('"Alpha notes"');
  });

  test("wiki with archetypes.json and a note naming no archetypes passes cleanly and refuses uncomposed boxes", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), archetypesTableJson, "utf8");
    writeLogRows(wiki, [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tTrimmed the shared hedge.\t2026-04-10\tmail:1\t-\t-\tnormal\t-",
    ]);
    const cli = makeCli(stateHome);

    const cleanCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanCheck.kind).toBe("envelope");
    if (cleanCheck.kind !== "envelope") throw new Error("Expected envelope");
    expect(readFamilyCheckFindings(cleanCheck.envelope.result.data)).toEqual(
      [],
    );

    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "Shared ledger",
        plain: sharedBoxPlain,
        appearance: "command",
        fields: "claim evidence none",
      }),
    );
    expect(put.kind).toBe("envelope");
    const badCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(badCheck.kind).toBe("envelope");
    if (badCheck.kind !== "envelope") throw new Error("Expected envelope");
    const relKinds = readFamilyCheckFindings(badCheck.envelope.result.data)
      .filter((f) => f.check === "relationship")
      .map((f) => f.kind);
    expect(relKinds).toContain("shape-unknown-heading");
  });

  test("duplicate composed box heading is reported in family check", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), archetypesTableJson, "utf8");
    addArchetypesHeader(wiki, ["alpha"]);
    writeLogRows(wiki, [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tTrimmed the shared hedge.\t2026-04-10\tmail:1\t-\t-\tnormal\t-",
    ]);
    const cli = makeCli(stateHome);
    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const noteText = readFileSync(notePath, "utf8");
    writeFileSync(
      notePath,
      noteText.replace(
        "## Evidence",
        `## Relationship\n\n${sharedBoxPlain}\n\n${sharedBoxPlain}\n\n## Evidence`,
      ),
      "utf8",
    );

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    const relFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    ).filter((f) => f.check === "relationship");
    expect(relFindings.map((f) => f.kind)).toEqual(["shape-block-order"]);
    expect(relFindings[0]?.detail).toContain("appears more than once");
  });

  test("invalid archetypes.json reports archetype findings without telling the owner to delete valid composed boxes", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), archetypesTableJson, "utf8");
    addArchetypesHeader(wiki, ["alpha"]);
    writeLogRows(wiki, [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tTrimmed the shared hedge.\t2026-04-10\tmail:1\t-\t-\tnormal\t-",
    ]);
    const cli = makeCli(stateHome);
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "Shared ledger",
        plain: sharedBoxPlain,
        appearance: "command",
        fields: "claim evidence none",
      }),
    );
    expect(put.kind).toBe("envelope");
    writeFileSync(join(wiki, "archetypes.json"), "{ invalid json", "utf8");

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    const allFindings = readFamilyCheckFindings(checkRun.envelope.result.data);
    expect(
      allFindings.filter((f) => f.check === "archetype").length,
    ).toBeGreaterThan(0);
    expect(allFindings.filter((f) => f.check === "relationship")).toEqual([]);
  });
});
