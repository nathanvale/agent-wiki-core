import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blockKeyFromPlainBlock } from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  pushAprilChatBatch,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import {
  captureProcessRun,
  evidenceShowConsumerCliPath,
  consumerEnvForEvidenceShow,
  evidenceShowCli,
  reflectionTextValue,
  seedEvidenceShowWiki,
  sha256File,
  withheldLogSentinel,
} from "./support/evidence-show.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  firstStoreId,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  parseJsonRecord,
  readObject,
  readString,
  readStringArray,
} from "./support/json.ts";
import {
  allLinkGuardSentinels,
  buildLinkGuardFailureModes,
  captureInProcessRun,
  collectZeroLeakText,
  linkRefA,
} from "./support/link-guard.ts";
import {
  chapterFields,
  blockPutArgv,
} from "./support/relationship-recorded.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import {
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(4);

describe("spec M ticket 4: whole-note read, no-store, and zero-mutation", () => {
  test("whole-note read returns recorded and unrecorded blocks in note order with draftLevel, provenance, recalledIdeas, and claim parity", async () => {
    const { wiki, cli, aprilHeading, mayDraftHeading } =
      await seedEvidenceShowWiki();
    const wholeRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(wholeRun.kind).toBe("envelope");
    if (wholeRun.kind !== "envelope") return;
    expect(wholeRun.exitCode, wholeRun.envelope.message).toBe(0);
    const data = readObject(wholeRun.envelope.result.data, "data", (r) => r);
    expect(data["kind"]).toBe("whole-note");
    expect(data["draftLevel"]).toBe("normal");
    const blocks = readRecordsArray(data["blocks"], "blocks");
    expect(blocks.map((block) => block["heading"])).toEqual([
      "The story so far",
      mayDraftHeading,
      aprilHeading,
      "2026-03 March · Spring beds cleared",
      "My notes",
    ]);

    const draftBlock = blocks[1];
    expect(draftBlock?.["recorded"]).toBe(true);
    expect(draftBlock?.["draft"]).toBe(true);
    const draftProv = readObject(
      draftBlock?.["provenance"],
      "draftProv",
      (r) => r,
    );
    expect(draftProv["approved"]).toBeUndefined();

    const aprilBlock = blocks[2];
    expect(aprilBlock?.["recorded"]).toBe(true);
    expect(aprilBlock?.["draft"]).toBe(false);
    expect(aprilBlock?.["sealMatches"]).toBe(true);
    expect(
      readStringArray(aprilBlock?.["recalledIdeas"], "recalledIdeas"),
    ).toEqual(["Quiet Harbour: Stay curious / Listen first / Name the rhythm"]);

    const handKeptBlock = blocks[4];
    expect(handKeptBlock).toEqual({
      kind: "unrecorded",
      recorded: false,
      heading: "My notes",
    });

    const singleClaimRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "claim 2026-04 3",
    ]);
    expect(singleClaimRun.kind).toBe("envelope");
    if (singleClaimRun.kind === "envelope") {
      const singleData = readObject(
        singleClaimRun.envelope.result.data,
        "singleData",
        (r) => r,
      );
      const aprilClaims = readRecordsArray(
        aprilBlock?.["claims"],
        "aprilClaims",
      );
      expect(aprilClaims[2]).toEqual(
        readObject(singleData["claim"], "singleClaim", (r) => r),
      );
    }
  });

  test("whole-note read populates seal, writtenDay, held April provenance fields, absence of unheld fields, and recorded brief and March blocks", async () => {
    const { wiki, cli } = await seedEvidenceShowWiki();
    const wholeRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(wholeRun.kind).toBe("envelope");
    if (wholeRun.kind !== "envelope") return;
    const data = readObject(wholeRun.envelope.result.data, "data", (r) => r);
    const blocks = readRecordsArray(data["blocks"], "blocks");
    const briefBlock = blocks[0];
    const aprilBlock = blocks[2];
    const marchBlock = blocks[3];
    expect(briefBlock?.["recorded"]).toBe(true);
    expect(marchBlock?.["recorded"]).toBe(true);
    expect(readString(aprilBlock?.["seal"], "april.seal")).toMatch(
      /^v1:sha256:[0-9a-f]{64}$/,
    );
    expect(readString(aprilBlock?.["writtenDay"], "april.writtenDay")).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
    const aprilProv = readObject(
      aprilBlock?.["provenance"],
      "april.provenance",
      (r) => r,
    );
    const aprilWindow = readObject(
      aprilProv["window"],
      "april.window",
      (r) => r,
    );
    expect(aprilWindow["timeZone"]).toBe("Europe/Lisbon");
    expect(aprilProv["counted"]).toEqual([
      { count: 1, name: "reflection" },
      { count: 1, name: "text" },
    ]);
    expect(aprilProv["writtenEpisodes"]).toBe(1);
    expect(aprilProv["reflections"]).toBe(1);
    expect(aprilProv["links"]).toBe(1);
    const unheldKeys = [
      "skipped",
      "rememberedLater",
      "logRows",
      "archetypeVersions",
      "revised",
      "replaces",
      "read",
      "foldedChapters",
    ].filter((key) => aprilProv[key] !== undefined);
    expect(unheldKeys).toEqual([]);
  });

  test("omits folded chapters from whole-note read while resolving chapter references to them", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      calendar: {
        timeZone: "Australia/Sydney",
        clock: () => new Date("2026-01-02T10:00:00Z"),
      },
      relationship: {
        sectionHeading: "Relationship",
        writtenSources: ["chat", "mail"],
        reflectionSource: "reflection",
        reflectionKind: "own-words",
        chapterLength: "quarterly",
        labelWords: ["flaky"],
        toneWords: ["warm"],
        healthWords: ["allergy"],
        emptyHeadings: ["Notes"],
      },
    });
    await pushAprilChatBatch(cli, wiki);
    const chapterPlain = [
      "### 2025-07 Q3 Jul to Sep · Rain on the ridge",
      "",
      "1 Jul to 30 Sep 2025 · 4 texts · no gaps · approved by Owner",
      "",
      "- Observed: We hiked together in the rain and shared soup.",
    ].join("\n");
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: blockKeyFromPlainBlock(chapterPlain),
        plain: chapterPlain,
        appearance: "approved",
        fields: chapterFields({
          window: "2025-07-01 to 2025-09-30 Australia/Sydney",
          counted: "4 texts",
          writtenEpisodes: "2",
          claimEvidence: "1: chat:1",
          approved: "2025-10-02 by Owner",
        }),
      }),
    );
    expect(put.kind).toBe("envelope");
    if (put.kind === "envelope")
      expect(put.exitCode, put.envelope.message).toBe(0);

    const foldDraft = writeDraftFile(
      [
        "## Relationship",
        "",
        "### 2025 · volume, 1 chapter · Rainy summer",
        "",
        "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 2 Jan 2026.",
        "",
        "- Observed: We hiked in the rain and shared soup.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    );
    const foldedApply = await runChapterApplyInProcess(cli, wiki, foldDraft);
    expect(foldedApply.exitCode, foldedApply.envelope.message).toBe(0);

    const wholeRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(wholeRun.kind).toBe("envelope");
    if (wholeRun.kind !== "envelope") return;
    expect(wholeRun.exitCode, wholeRun.envelope.message).toBe(0);
    const data = readObject(wholeRun.envelope.result.data, "data", (r) => r);
    const blocks = readRecordsArray(data["blocks"], "blocks");
    expect(blocks.map((block) => block["heading"])).toEqual([
      "The story so far",
      "Coming up",
      "2025 · volume, 1 chapter · Rainy summer",
    ]);
    const volumeBlock = blocks.find(
      (block) => block["heading"] === "2025 · volume, 1 chapter · Rainy summer",
    );
    const volumeClaims = readRecordsArray(
      volumeBlock?.["claims"],
      "volumeClaims",
    );
    const volumeEntries = readRecordsArray(
      volumeClaims[0]?.["entries"],
      "volumeEntries",
    );
    expect(volumeEntries[0]?.["kind"]).toBe("chapter");
    expect(volumeEntries[0]?.["chapterKey"]).toBe("2025-07");
  });

  test("no-store wiki yields all blocks recorded: false without creating a store file", async () => {
    const stateHome = newStateHome();
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: [
            "### 2026-04 April · Quiet month",
            "",
            "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Ada",
            "",
            "- Observed: Hand-kept chapter.",
          ].join("\n"),
        }),
      },
    });
    writeFileSync(
      join(wiki, "item-store-id.json"),
      JSON.stringify({ version: 1, storeId: firstStoreId }),
      "utf8",
    );
    const storePath = storeSelectionIn(stateHome, firstStoreId).path;
    expect(existsSync(storePath)).toBe(false);

    const cli = evidenceShowCli({ stateHome });
    const run = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const data = readObject(run.envelope.result.data, "data", (r) => r);
    const blocks = readRecordsArray(data["blocks"], "blocks");
    expect(blocks).toEqual([
      {
        kind: "unrecorded",
        recorded: false,
        heading: "2026-04 April · Quiet month",
      },
    ]);
    expect(existsSync(storePath)).toBe(false);
  });

  test(
    "real CLI whole-note JSON and plain runs leave note file and SQLite store file byte-identical (SHA-256)",
    async () => {
      const { wiki, stateHome, notePath, storePath } =
        await seedEvidenceShowWiki();
      const noteBefore = sha256File(notePath);
      const storeBefore = sha256File(storePath);
      const env = consumerEnvForEvidenceShow(stateHome);

      const jsonRun = spawnCliJson(
        evidenceShowConsumerCliPath,
        ["evidence", "show", "--wiki", wiki, "--record", "person_ada"],
        { extraEnv: env },
      );
      expect(jsonRun.exitCode, `${jsonRun.stderr}${jsonRun.stdout}`).toBe(0);
      const envelope = parseJsonRecord(jsonRun.stdout, "json stdout");
      const result = readObject(envelope["result"], "result", (r) => r);
      const data = readObject(result["data"], "data", (r) => r);
      expect(data["kind"]).toBe("whole-note");
      expect(data["draftLevel"]).toBe("normal");

      const plainRun = spawnCliPlain(
        evidenceShowConsumerCliPath,
        ["evidence", "show", "--wiki", wiki, "--record", "person_ada"],
        { extraEnv: env },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stdout).toContain("Draft level: normal");
      expect(plainRun.stdout).toContain(reflectionTextValue);
      expect(plainRun.stdout).not.toContain(withheldLogSentinel);

      const singlePlain = spawnCliPlain(
        evidenceShowConsumerCliPath,
        [
          "evidence",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--reference",
          "claim 2026-04 1",
        ],
        { extraEnv: env },
      );
      expect(singlePlain.exitCode, singlePlain.stderr).toBe(0);
      expect(sha256File(notePath)).toBe(noteBefore);
      expect(sha256File(storePath)).toBe(storeBefore);
    },
    realProcessTimeout,
  );
});

describe("spec M ticket 4: zero-leak byte scan across all 8 link-guard failure modes", () => {
  test("never leaks any guard sentinel or withheld log text to stdout, stderr, envelope, plain output, or XDG_STATE_HOME and collapses all 8 modes identically", async () => {
    const seeded = await seedEvidenceShowWiki();
    const captures = [];
    const plainOutputs: string[] = [];
    const plainStderrs: string[] = [];
    const wholeEnvelopes = new Set<string>();
    const wholePlains = new Set<string>();
    const linkEnvelopes = new Set<string>();
    const linkPlains = new Set<string>();
    let wholeEnvelopeCount = 0;
    let linkEnvelopeCount = 0;
    for (const mode of buildLinkGuardFailureModes()) {
      const modeCli = evidenceShowCli({
        stateHome: seeded.stateHome,
        ...(mode.guard === undefined ? {} : { linkGuard: mode.guard }),
        ...(mode.timeoutMs === undefined
          ? {}
          : { linkGuardTimeoutMs: mode.timeoutMs }),
      });
      const wholeArgs = [
        "evidence",
        "show",
        "--wiki",
        seeded.wiki,
        "--record",
        "person_ada",
      ];
      const wholeCap = await captureInProcessRun(modeCli, wholeArgs);
      captures.push(wholeCap);
      if (wholeCap.outcome.kind === "envelope") {
        wholeEnvelopeCount += 1;
        wholeEnvelopes.add(
          JSON.stringify({
            ...wholeCap.outcome.envelope,
            result: {
              ...wholeCap.outcome.envelope.result,
              runId: "NORMALISED_RUN_ID",
            },
          }),
        );
      }
      const wholePlainCap = await captureProcessRun(modeCli, wholeArgs);
      if (wholePlainCap.exitCode === 0) {
        plainOutputs.push(wholePlainCap.stdout);
        plainStderrs.push(wholePlainCap.stderr);
        wholePlains.add(wholePlainCap.stdout);
      }
      const linkArgs = [
        "evidence",
        "show",
        "--wiki",
        seeded.wiki,
        "--record",
        "person_ada",
        "--reference",
        `link ${linkRefA}`,
      ];
      const linkCap = await captureInProcessRun(modeCli, linkArgs);
      captures.push(linkCap);
      if (linkCap.outcome.kind === "envelope") {
        linkEnvelopeCount += 1;
        linkEnvelopes.add(
          JSON.stringify({
            ...linkCap.outcome.envelope,
            result: {
              ...linkCap.outcome.envelope.result,
              runId: "NORMALISED_RUN_ID",
            },
          }),
        );
      }
      const linkPlainCap = await captureProcessRun(modeCli, linkArgs);
      if (linkPlainCap.exitCode === 0) {
        plainOutputs.push(linkPlainCap.stdout);
        plainStderrs.push(linkPlainCap.stderr);
        linkPlains.add(linkPlainCap.stdout);
      }
    }

    const combinedText = [
      collectZeroLeakText(captures, seeded.stateHome),
      ...plainOutputs,
      ...plainStderrs,
    ].join("\n");
    const leaked = [...allLinkGuardSentinels, withheldLogSentinel].filter(
      (sentinel) => combinedText.includes(sentinel),
    );
    expect(leaked).toEqual([]);
    expect(captures.length).toBe(16);
    expect(plainOutputs.length).toBe(16);
    expect(wholeEnvelopes.size).toBe(1);
    expect(wholeEnvelopeCount).toBe(8);
    expect(wholePlains.size).toBe(1);
    expect(linkEnvelopes.size).toBe(1);
    expect(linkEnvelopeCount).toBe(8);
    expect(linkPlains.size).toBe(1);
  });
});
