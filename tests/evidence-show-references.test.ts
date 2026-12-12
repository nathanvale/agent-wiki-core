import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { unavailablePlaceholder } from "../src/commands/mount.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import {
  captureProcessRun,
  evidenceShowConsumerCliPath,
  consumerEnvForEvidenceShow,
  evidenceShowCli,
  reflectionTextValue,
  seedEvidenceShowWiki,
  withheldLogSentinel,
} from "./support/evidence-show.ts";
import { parseJsonRecord, readObject, readString } from "./support/json.ts";
import { buildLinkGuardFailureModes, linkRefA } from "./support/link-guard.ts";
import {
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(4);

describe("spec M ticket 4: single-reference resolution", () => {
  test("resolves claim <yyyy-mm> <n>, brief <n>, and yyyy-mm in-process", async () => {
    const { wiki, cli, marchHeading, aprilHeading } =
      await seedEvidenceShowWiki();

    const claimRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "claim 2026-04 1",
    ]);
    expect(claimRun.kind).toBe("envelope");
    if (claimRun.kind !== "envelope") return;
    expect(claimRun.exitCode, claimRun.envelope.message).toBe(0);
    const claimData = readObject(
      claimRun.envelope.result.data,
      "data",
      (r) => r,
    );
    expect(claimData["kind"]).toBe("claim");
    expect(claimData["draftLevel"]).toBe("normal");
    const claim = readObject(claimData["claim"], "claim", (r) => r);
    const entries = readRecordsArray(claim["entries"], "claim.entries");
    expect(entries).toHaveLength(2);
    expect(entries[0]?.["kind"]).toBe("locator");
    expect(entries[0]?.["text"]).toBeUndefined();
    expect(entries[1]?.["kind"]).toBe("not-held");

    const briefRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "brief 1",
    ]);
    expect(briefRun.kind).toBe("envelope");
    if (briefRun.kind !== "envelope") return;
    expect(briefRun.exitCode, briefRun.envelope.message).toBe(0);
    const briefData = readObject(
      briefRun.envelope.result.data,
      "data",
      (r) => r,
    );
    const briefClaim = readObject(briefData["claim"], "brief.claim", (r) => r);
    const briefEntries = readRecordsArray(
      briefClaim["entries"],
      "brief.entries",
    );
    expect(briefEntries[0]?.["kind"]).toBe("chapter");
    expect(briefEntries[0]?.["title"]).toBe(marchHeading);

    const chapterRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "2026-04",
    ]);
    expect(chapterRun.kind).toBe("envelope");
    if (chapterRun.kind !== "envelope") return;
    expect(chapterRun.exitCode, chapterRun.envelope.message).toBe(0);
    const chapterData = readObject(
      chapterRun.envelope.result.data,
      "data",
      (r) => r,
    );
    const block = readObject(chapterData["block"], "block", (r) => r);
    expect(block["heading"]).toBe(aprilHeading);
    expect(block["recorded"]).toBe(true);
  });

  test("resolves source locators: reflection text only, non-reflection no text, other-record and absent not-held", async () => {
    const { wiki, cli } = await seedEvidenceShowWiki();

    const reflRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "reflection:ada-refl",
    ]);
    expect(reflRun.kind).toBe("envelope");
    if (reflRun.kind !== "envelope") return;
    const reflData = readObject(reflRun.envelope.result.data, "data", (r) => r);
    const reflEntry = readObject(reflData["entry"], "entry", (r) => r);
    expect(reflEntry["kind"]).toBe("locator");
    expect(reflEntry["source"]).toBe("reflection");
    expect(reflEntry["localDay"]).toBe("2026-04-15");
    expect(reflEntry["text"]).toBe(reflectionTextValue);

    const chatRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "chat:ada-april",
    ]);
    expect(chatRun.kind).toBe("envelope");
    if (chatRun.kind !== "envelope") return;
    const chatData = readObject(chatRun.envelope.result.data, "data", (r) => r);
    const chatEntry = readObject(chatData["entry"], "entry", (r) => r);
    expect(chatEntry["kind"]).toBe("locator");
    expect(chatEntry["channel"]).toBe("direct");
    expect(chatEntry["text"]).toBeUndefined();

    const otherRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "chat:other-april",
    ]);
    expect(otherRun.kind).toBe("envelope");
    if (otherRun.kind !== "envelope") return;
    const otherData = readObject(
      otherRun.envelope.result.data,
      "data",
      (r) => r,
    );
    const otherEntry = readObject(otherData["entry"], "entry", (r) => r);
    expect(otherEntry["kind"]).toBe("not-held");
  });

  test("resolves withheld log row as { id, date, kind } only at normal and full row at high", async () => {
    const normalSeed = await seedEvidenceShowWiki({
      archetype: "normal-layer",
    });
    const withheldRun = await normalSeed.cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      normalSeed.wiki,
      "--record",
      "person_ada",
      "--reference",
      "log L2",
    ]);
    expect(withheldRun.kind).toBe("envelope");
    if (withheldRun.kind !== "envelope") return;
    const withheldJson = JSON.stringify(withheldRun.envelope);
    expect(withheldJson).not.toContain(withheldLogSentinel);
    const withheldData = readObject(
      withheldRun.envelope.result.data,
      "data",
      (r) => r,
    );
    const withheldEntry = readObject(withheldData["entry"], "entry", (r) => r);
    expect(withheldEntry["kind"]).toBe("log-withheld");
    expect(withheldEntry["withheld"]).toBe(true);
    const withheldRow = readObject(withheldEntry["row"], "row", (r) => r);
    expect(Object.keys(withheldRow).toSorted()).toEqual(["date", "id", "kind"]);
    expect(withheldRow["id"]).toBe("L2");

    const highSeed = await seedEvidenceShowWiki({ archetype: "high-layer" });
    const visibleRun = await highSeed.cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      highSeed.wiki,
      "--record",
      "person_ada",
      "--reference",
      "log L2",
    ]);
    expect(visibleRun.kind).toBe("envelope");
    if (visibleRun.kind !== "envelope") return;
    const visibleData = readObject(
      visibleRun.envelope.result.data,
      "data",
      (r) => r,
    );
    const visibleEntry = readObject(visibleData["entry"], "entry", (r) => r);
    expect(visibleEntry["kind"]).toBe("log");
    expect(visibleEntry["withheld"]).toBe(false);
    const visibleRow = readObject(visibleEntry["row"], "row", (r) => r);
    expect(readString(visibleRow["what"], "row.what")).toContain(
      withheldLogSentinel,
    );
  });

  test("resolves link reference with purpose show, deduplicates across multiple blocks, and checks citingRecord", async () => {
    const seenPurposes: string[] = [];
    const seenRefs: string[] = [];
    const seenCitingRecords: string[] = [];
    const seeded = await seedEvidenceShowWiki({
      linkGuard: (request) => {
        seenPurposes.push(request.purpose);
        seenRefs.push(request.reference);
        seenCitingRecords.push(request.citingRecord);
        return Promise.resolve("shown-to-owner");
      },
    });
    const wholeRun = await seeded.cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(wholeRun.kind).toBe("envelope");
    if (wholeRun.kind !== "envelope") return;
    expect(wholeRun.exitCode, wholeRun.envelope.message).toBe(0);
    expect(seenPurposes).toEqual(["show"]);
    expect(seenRefs).toEqual([linkRefA]);
    expect(seenCitingRecords).toEqual(["person_ada"]);

    const wholeData = readObject(
      wholeRun.envelope.result.data,
      "wholeData",
      (r) => r,
    );
    const blocks = readRecordsArray(wholeData["blocks"], "blocks");
    const mayClaims = readRecordsArray(blocks[1]?.["claims"], "mayClaims");
    const mayEntries = readRecordsArray(
      mayClaims[0]?.["entries"],
      "mayEntries",
    );
    const aprilClaims = readRecordsArray(blocks[2]?.["claims"], "aprilClaims");
    const aprilEntries = readRecordsArray(
      aprilClaims[3]?.["entries"],
      "aprilEntries",
    );
    const mayLink = mayEntries[1];
    const aprilLink = aprilEntries[0];
    expect(mayLink?.["kind"]).toBe("link");
    expect(mayLink?.["releasedForm"]).toBe("shown-to-owner");
    expect(aprilLink?.["kind"]).toBe("link");
    expect(aprilLink?.["releasedForm"]).toBe("shown-to-owner");
    expect(readString(aprilLink?.["note"], "entry.note")).toMatch(
      /owner's own tools/i,
    );
  });

  test("collapses all 8 link-guard failure modes to byte-identical normalised envelopes and plain lines", async () => {
    const seeded = await seedEvidenceShowWiki();
    const renderedEnvelopes = new Set<string>();
    const renderedPlains = new Set<string>();
    const modes = buildLinkGuardFailureModes();
    expect(modes).toHaveLength(8);
    for (const mode of modes) {
      const modeCli = evidenceShowCli({
        stateHome: seeded.stateHome,
        ...(mode.guard === undefined ? {} : { linkGuard: mode.guard }),
        ...(mode.timeoutMs === undefined
          ? {}
          : { linkGuardTimeoutMs: mode.timeoutMs }),
      });
      const modeArgs = [
        "evidence",
        "show",
        "--wiki",
        seeded.wiki,
        "--record",
        "person_ada",
        "--reference",
        `link ${linkRefA}`,
      ];
      const modeRun = await modeCli.inProcess(modeArgs);
      expect(modeRun.kind).toBe("envelope");
      if (modeRun.kind === "envelope") {
        const modeData = readObject(
          modeRun.envelope.result.data,
          "data",
          (r) => r,
        );
        const modeEntry = readObject(modeData["entry"], "entry", (r) => r);
        expect(modeEntry["display"]).toBe(unavailablePlaceholder);
        renderedEnvelopes.add(
          JSON.stringify({
            ...modeRun.envelope,
            result: {
              ...modeRun.envelope.result,
              runId: "NORMALISED_RUN_ID",
            },
          }),
        );
      }
      const plainRun = await captureProcessRun(modeCli, modeArgs);
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      renderedPlains.add(plainRun.stdout);
    }
    expect(renderedEnvelopes.size).toBe(1);
    expect(renderedPlains.size).toBe(1);
  });

  test(
    "resolves single reference through real CLI subprocess in JSON and plain output",
    async () => {
      const { wiki, stateHome } = await seedEvidenceShowWiki();
      const env = consumerEnvForEvidenceShow(stateHome);
      const jsonRun = spawnCliJson(
        evidenceShowConsumerCliPath,
        [
          "evidence",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--reference",
          "claim 2026-04 2",
        ],
        { extraEnv: env },
      );
      expect(jsonRun.exitCode, `${jsonRun.stderr}${jsonRun.stdout}`).toBe(0);
      const envelope = parseJsonRecord(jsonRun.stdout, "json stdout");
      const result = readObject(envelope["result"], "result", (r) => r);
      const data = readObject(result["data"], "data", (r) => r);
      expect(data["kind"]).toBe("claim");
      expect(data["draftLevel"]).toBe("normal");

      const plainRun = spawnCliPlain(
        evidenceShowConsumerCliPath,
        [
          "evidence",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--reference",
          "claim 2026-04 2",
        ],
        { extraEnv: env },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stdout).toContain("Draft level: normal");
      expect(plainRun.stdout).toContain(reflectionTextValue);
    },
    realProcessTimeout,
  );

  test("includes unheaded loose Relationship text as an unrecorded block in note order", async () => {
    const { wiki, cli, notePath } = await seedEvidenceShowWiki();
    const current = readFileSync(notePath, "utf8");
    const briefStart =
      "## Relationship\n\n<!-- BEGIN:agent-wiki-core-block The story so far -->";
    expect(current).toContain(briefStart);
    const updated = current.replace(
      briefStart,
      briefStart.replace("\n\n", "\n\nLoose hand-kept intro paragraph.\n\n"),
    );
    writeFileSync(notePath, updated, "utf8");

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
    expect(blocks[0]).toEqual({
      kind: "unrecorded",
      recorded: false,
      heading: "(unheaded)",
    });
    expect(blocks[1]?.["heading"]).toBe("The story so far");
  });

  test("does not fall back to an older folded chapter version when the latest version does not parse as a chapter", async () => {
    const { wiki, cli, storePath } = await seedEvidenceShowWiki();
    const staleSummary =
      "1 Jul to 30 Sep 2025 · 4 texts · no gaps · approved by Ada";
    const v1Plain = [
      "### 2025-07 Q3 Jul to Sep · Stale folded chapter",
      "",
      staleSummary,
      "",
      "- Observed: Stale folded claim.",
    ].join("\n");
    const database = new Database(storePath);
    try {
      const insert = database.query(
        "INSERT INTO block_entries (record_id, section, block_key, version, seal, fields, written_at, route, operation_id, state, adapter_key, plain_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      insert.run(
        "person_ada",
        "Relationship",
        "2025-07 Q3",
        1,
        "v1:sha256:0000000000000000000000000000000000000000000000000000000000000001",
        "window 2025-07-01 to 2025-09-30 Europe/Lisbon",
        "2025-10-01T10:00:00Z",
        "chapter.apply",
        "op-folded-v1",
        "left-note",
        null,
        v1Plain,
      );
      insert.run(
        "person_ada",
        "Relationship",
        "2025-07 Q3",
        2,
        "v1:sha256:0000000000000000000000000000000000000000000000000000000000000002",
        "",
        "2025-10-02T10:00:00Z",
        "chapter.apply",
        "op-folded-v2",
        "left-note",
        null,
        "Unheaded non-chapter replacement text.",
      );
    } finally {
      database.close();
    }

    const chapterRefRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "chapter 2025-07",
    ]);
    expect(chapterRefRun.kind).toBe("envelope");
    if (chapterRefRun.kind !== "envelope") return;
    expect(chapterRefRun.exitCode, chapterRefRun.envelope.message).toBe(0);
    const data = readObject(
      chapterRefRun.envelope.result.data,
      "data",
      (r) => r,
    );
    const entry = readObject(data["entry"], "entry", (r) => r);
    expect(entry).toEqual({
      kind: "not-held",
      entryKind: "chapter",
      raw: "chapter 2025-07",
    });
    expect(JSON.stringify(chapterRefRun.envelope)).not.toContain(staleSummary);
  });
});
