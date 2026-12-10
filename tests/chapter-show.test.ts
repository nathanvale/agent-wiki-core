import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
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
} from "./support/relationship-recorded.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(4);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function snapshotFolderEntries(folderPath: string): readonly {
  readonly name: string;
  readonly size: number;
  readonly mtimeMs: number;
}[] {
  return readdirSync(folderPath)
    .toSorted()
    .map((name) => {
      const info = statSync(join(folderPath, name));
      return { name, size: info.size, mtimeMs: info.mtimeMs };
    });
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
      reflectionKind: "own-words",
      chapterLength: "quarterly",
      labelWords: ["flaky"],
      toneWords: ["warm"],
      healthWords: ["allergy"],
      emptyHeadings: ["Notes"],
    },
  });
}

function consumerEnvForShow(
  stateHome: string,
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_TIME_ZONE: "Australia/Sydney",
    FIXTURE_WIKI_CLOCK: "2026-01-02T10:00:00Z",
    FIXTURE_WIKI_CHAPTER_LENGTH: "quarterly",
  };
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

async function seedTwoApprovedVersions(stateHome: string): Promise<{
  readonly wiki: string;
  readonly cli: ReturnType<typeof showCli>;
  readonly notePath: string;
  readonly storePath: string;
  readonly storeDir: string;
}> {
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
    if (put.kind !== "envelope" || put.exitCode !== 0) {
      throw new Error("Failed to seed approved chapter version.");
    }
  }
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const storePath = storeSelectionIn(stateHome, firstStoreId).path;
  return { wiki, cli, notePath, storePath, storeDir: dirname(storePath) };
}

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

  test("block-read.ts opens the item store read-only via openItemStoreReadOnly and never opens read-write", () => {
    const source = readFileSync(
      join(root, "src/shared/item-store/block-read.ts"),
      "utf8",
    );
    expect(source).toContain("openItemStoreReadOnly");
    expect(source).not.toContain("new Database");
    expect(source).not.toContain("openItemStore(");
    expect(source).not.toContain("writingStore");
  });
});

describe("spec K ticket 3 AC 4: chapter show output, versioning, zero leaks, and byte invariance", () => {
  test(
    "in-note chapter show prints latest version, leaks zero seals/locators/evidence in JSON and plain stdout, and leaves note and store folder untouched",
    async () => {
      const stateHome = newStateHome();
      const { wiki, cli, notePath, storePath, storeDir } =
        await seedTwoApprovedVersions(stateHome);

      const noteBefore = sha256File(notePath);
      const storeBefore = sha256File(storePath);
      const folderBefore = snapshotFolderEntries(storeDir);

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
        const fullEnvelope = JSON.stringify(inNoteRun.envelope);
        expect(fullEnvelope).not.toContain("v1:sha256:");
        expect(fullEnvelope).not.toContain("chat:1");
        expect(fullEnvelope).not.toContain("claim evidence");
      }

      const plainRun = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--chapter-key",
          "2025-07",
        ],
        { extraEnv: consumerEnvForShow(stateHome) },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stdout).toContain("Placement: in-note");
      expect(plainRun.stdout).toContain(chapter2025Q3V2);
      expect(plainRun.stdout).not.toContain("v1:sha256:");
      expect(plainRun.stdout).not.toContain("chat:1");
      expect(plainRun.stdout).not.toContain("claim evidence");

      expect(sha256File(notePath)).toBe(noteBefore);
      expect(sha256File(storePath)).toBe(storeBefore);
      expect(snapshotFolderEntries(storeDir)).toEqual(folderBefore);
    },
    realProcessTimeout,
  );

  test(
    "folded chapter show prints latest version, leaks zero seals/locators/evidence in JSON and plain stdout, and leaves note and store folder untouched",
    async () => {
      const stateHome = newStateHome();
      const { wiki, cli, notePath, storePath, storeDir } =
        await seedTwoApprovedVersions(stateHome);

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
      const folderAfterFold = snapshotFolderEntries(storeDir);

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
        const fullEnvelope = JSON.stringify(foldedRun.envelope);
        expect(fullEnvelope).not.toContain("v1:sha256:");
        expect(fullEnvelope).not.toContain("chat:1");
        expect(fullEnvelope).not.toContain("claim evidence");
      }

      const plainRun = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--chapter-key",
          "2025-07",
        ],
        { extraEnv: consumerEnvForShow(stateHome) },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stdout).toContain("Placement: folded");
      expect(plainRun.stdout).toContain(chapter2025Q3V2);
      expect(plainRun.stdout).not.toContain("v1:sha256:");
      expect(plainRun.stdout).not.toContain("chat:1");
      expect(plainRun.stdout).not.toContain("claim evidence");

      expect(sha256File(notePath)).toBe(noteAfterFold);
      expect(sha256File(storePath)).toBe(storeAfterFold);
      expect(snapshotFolderEntries(storeDir)).toEqual(folderAfterFold);
    },
    realProcessTimeout,
  );
});
