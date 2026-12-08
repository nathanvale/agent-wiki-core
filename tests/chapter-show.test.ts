import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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
  blockPutArgv,
  chapterFields,
  draftChapterPlain,
} from "./support/relationship-recorded.ts";
import { root } from "./support/wiki.ts";

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function showCli(stateHome: string, clockIso = "2026-01-02T10:00:00Z") {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    calendar: { timeZone: "Australia/Sydney", clock: () => new Date(clockIso) },
    relationship: {
      sectionHeading: "Relationship",
      writtenSources: ["chat", "mail"],
      reflectionSource: "reflection",
      chapterLength: "quarterly",
      labelWords: ["flaky"],
      toneWords: ["warm"],
      healthWords: ["allergy"],
      emptyHeadings: ["Notes"],
    },
  });
}

const chapter2025Q3V1 = [
  "### 2025-07 Q3 Jul to Sep · Rain on the ridge",
  "",
  "1 Jul to 30 Sep 2025 · 4 texts · no gaps · approved by Owner",
  "",
  "- Observed: We hiked together in the rain and shared soup.",
].join("\n");

const chapter2025Q3V2 = [
  "### 2025-07 Q3 Jul to Sep · Rain on the ridge revised",
  "1 Jul to 30 Sep 2025 · 4 texts · no gaps · approved by Owner",
  "",
  "- Observed: We hiked together in the rain and shared hot soup by the creek.",
].join("\n");

const chapter2025Q3Fields = chapterFields({
  window: "2025-07-01 to 2025-09-30 Australia/Sydney",
  counted: "4 texts",
  writtenEpisodes: "2",
  claimEvidence: "1: chat:1",
  approved: "2025-10-02 by Owner",
});

describe("spec K ticket 3 AC 4: chapter show discovery and gating", () => {
  test("recorded-surface.json lists chapter show as an inspect route with --chapter-key", () => {
    const surface = parseJsonRecord(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
      "recorded-surface.json",
    );
    const fixtureDiscovery = readObject(
      surface["fixtureDiscovery"],
      "fixtureDiscovery",
      (r) => r,
    );
    const availablePaths = readStringArray(
      fixtureDiscovery["availablePaths"],
      "fixtureDiscovery.availablePaths",
    );
    expect(availablePaths).toContain("fixture-wiki.chapter.show");

    const result = readObject(fixtureDiscovery["result"], "result", (r) => r);
    const data = readObject(result["data"], "data", (r) => r);
    const commands = readRecordsArray(data["commands"], "data.commands");
    const showEntry = commands.find((entry) => {
      const command = readObject(entry["command"], "command", (r) => r);
      return command["commandIdentity"] === "fixture-wiki.chapter.show";
    });
    expect(showEntry).toBeDefined();
    const text = JSON.stringify(showEntry);
    expect(text).toContain("--chapter-key");
    expect(text).toContain('"effectClass":"inspect"');
  });

  test("omits chapter show when either ingestion or relationship is disabled", async () => {
    const stateHome = newStateHome();
    const ingestionOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
    });
    const ingestionDiscover = await ingestionOnly.inProcess([
      "--discover-all",
      "--json",
    ]);
    expect(ingestionDiscover.kind).toBe("envelope");
    if (ingestionDiscover.kind === "envelope") {
      expect(JSON.stringify(ingestionDiscover.envelope)).not.toContain(
        "chapter.show",
      );
    }

    const relationshipOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      relationship: {
        sectionHeading: "Relationship",
        writtenSources: ["chat"],
        labelWords: [],
        toneWords: [],
        emptyHeadings: [],
      },
    });
    const relDiscover = await relationshipOnly.inProcess([
      "--discover-all",
      "--json",
    ]);
    expect(relDiscover.kind).toBe("envelope");
    if (relDiscover.kind === "envelope") {
      expect(JSON.stringify(relDiscover.envelope)).not.toContain(
        "chapter.show",
      );
    }
  });
});

describe("spec K ticket 3 AC 4: chapter show output, versioning, zero leaks, and byte invariance", () => {
  test("prints exact approved plain text for in-note and folded chapters, prints version in force, leaks zero seals/locators, and mutates zero bytes", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const cli = showCli(stateHome);
    await pushAprilChatBatch(cli, wiki);
    for (const plain of [chapter2025Q3V1, chapter2025Q3V2]) {
      const put = await cli.inProcess(
        blockPutArgv(wiki, {
          key: blockKeyFromPlainBlock(plain),
          plain,
          appearance: "approved",
          fields: chapter2025Q3Fields,
        }),
      );
      expect(put.kind).toBe("envelope");
      if (put.kind === "envelope") {
        expect(put.exitCode, put.envelope.message).toBe(0);
      }
    }

    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const storePath = storeSelectionIn(stateHome, firstStoreId).path;
    const noteBefore = sha256File(notePath);
    const storeBefore = sha256File(storePath);

    const inNoteRun = await cli.inProcess([
      "chapter",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--chapter-key",
      "2025-07",
    ]);
    expect(inNoteRun.kind).toBe("envelope");
    if (inNoteRun.kind === "envelope") {
      expect(inNoteRun.exitCode, inNoteRun.envelope.message).toBe(0);
      const data = readObject(
        inNoteRun.envelope.result.data,
        "show.data",
        (r) => r,
      );
      expect(data["placement"]).toBe("in-note");
      const chapter = readObject(data["chapter"], "show.chapter", (r) => r);
      expect(readString(chapter["plainText"], "plainText")).toBe(
        chapter2025Q3V2,
      );
      const serialized = JSON.stringify(inNoteRun.envelope.result.data);
      expect(serialized).not.toContain("v1:sha256:");
      expect(serialized).not.toContain("chat:1");
      expect(serialized).not.toContain("claim evidence");
    }
    expect(sha256File(notePath)).toBe(noteBefore);
    expect(sha256File(storePath)).toBe(storeBefore);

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

    const noteAfterFold = sha256File(notePath);
    const storeAfterFold = sha256File(storePath);

    const foldedRun = await cli.inProcess([
      "chapter",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--chapter-key",
      "2025-07",
    ]);
    expect(foldedRun.kind).toBe("envelope");
    if (foldedRun.kind === "envelope") {
      expect(foldedRun.exitCode, foldedRun.envelope.message).toBe(0);
      const data = readObject(
        foldedRun.envelope.result.data,
        "folded.data",
        (r) => r,
      );
      expect(data["placement"]).toBe("folded");
      const chapter = readObject(data["chapter"], "folded.chapter", (r) => r);
      expect(readString(chapter["plainText"], "plainText")).toBe(
        chapter2025Q3V2,
      );
    }
    expect(sha256File(notePath)).toBe(noteAfterFold);
    expect(sha256File(storePath)).toBe(storeAfterFold);
  });

  test("refuses ISO date, unknown key, draft chapter key, and hand-kept chapter key", async () => {
    const stateHome = newStateHome();
    const handKept = [
      "### 2024-10 Q4 Oct to Dec · Hand-kept chapter",
      "",
      "1 Oct to 31 Dec 2024 · 2 texts · no gaps · approved by Owner",
      "",
      "- Observed: We met for coffee.",
    ].join("\n");
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: handKept,
      }),
    });
    const cli = showCli(stateHome);
    await pushAprilChatBatch(cli, wiki);
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: blockKeyFromPlainBlock(draftChapterPlain),
        plain: draftChapterPlain,
        appearance: "draft",
        fields: chapterFields({
          window: "2026-10-01 to 2026-11-20 Australia/Sydney",
          counted: "42 texts, 10 emails",
          writtenEpisodes: "2",
          claimEvidence: "1: chat:1",
        }),
      }),
    );
    expect(put.kind).toBe("envelope");
    if (put.kind === "envelope") {
      expect(put.exitCode, put.envelope.message).toBe(0);
    }

    const cases: readonly {
      readonly key: string;
      readonly expected: RegExp;
    }[] = [
      { key: "2025-07-01", expected: /not a valid chapter key/i },
      { key: "2024-01", expected: /no approved chapter/i },
      { key: "2026-10", expected: /draft chapter/i },
      { key: "2024-10", expected: /hand-kept chapter/i },
    ];
    for (const item of cases) {
      const run = await cli.inProcess([
        "chapter",
        "show",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--chapter-key",
        item.key,
      ]);
      expect(run.kind).toBe("envelope");
      if (run.kind === "envelope") {
        expect(run.exitCode).not.toBe(0);
        expect(run.envelope.message).toMatch(item.expected);
      }
    }
  });
});
