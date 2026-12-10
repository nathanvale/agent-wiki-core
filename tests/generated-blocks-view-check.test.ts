import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import {
  formatSectionFindingLine,
  sectionSealRuleLine,
} from "../src/family/section-finding-line.ts";
import { surfaceFindingsForSection } from "../src/family/surface-seal-check.ts";
import { renderCalloutBlock } from "../src/note-surface/obsidian-callout.ts";
import {
  type NoteSurface,
  blockKeyFromHeading,
  nativeBlockHandle,
  normalizePlainBlock,
  surfaceRevision,
} from "../src/note-surface/rules.ts";
import { parseStoreArrival } from "../src/shared/generated-blocks/rules.ts";
import { readStoreItemsThrough } from "../src/shared/item-store/read-through.ts";
import { storeRefusalFrom } from "../src/shared/item-store/refusals.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  makeLogLine,
  seedGeneratedBlocksOnDisk,
  testRelationshipSettings,
  writeWeeklyLog,
} from "./support/generated-blocks-seed.ts";
import {
  ingestionWiki,
  newStateHome,
  runFixtureProcess,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

function mustArrival(value: number) {
  const arrival = parseStoreArrival(value);
  if (arrival === null) throw new Error(`Invalid arrival: ${String(value)}`);
  return arrival;
}

describe("notice-detail formatting and SQLite busy refusal", () => {
  test("formatNoticeDetail keeps line 1 <= 120 chars including 100-char record ID with full command on line 2", () => {
    const shortDetail = formatSectionFindingLine({
      summary: "The story so far changed",
      noteLabel: "Ada Mercer",
      command: "brief refresh --record person_ada --rescue",
    });
    expect(shortDetail.split("\n")).toHaveLength(1);
    expect(shortDetail.length).toBeLessThanOrEqual(120);
    expect(shortDetail).toContain("Ada Mercer");
    expect(shortDetail).toContain("brief refresh --record person_ada --rescue");

    const longId = `person_${"a".repeat(93)}`;
    const longCommand = `brief refresh --record ${longId} --rescue`;
    const longDetail = formatSectionFindingLine({
      summary: "The story so far changed",
      noteLabel: "Ada Mercer",
      command: longCommand,
    });
    const lines = longDetail.split("\n");
    expect(lines).toHaveLength(2);
    expect((lines[0] ?? "").length).toBeLessThanOrEqual(120);
    expect(lines[0]?.endsWith("...")).toBe(true);
    expect(lines[1]).toBe(`Run: ${longCommand}`);
  });

  test("storeRefusalFrom maps extended SQLITE_BUSY_SNAPSHOT and SQLITE_LOCKED_SHAREDCACHE to busy", () => {
    expect(storeRefusalFrom({ code: "SQLITE_BUSY_SNAPSHOT" }).reason).toBe(
      "busy",
    );
    expect(storeRefusalFrom({ code: "SQLITE_LOCKED_SHAREDCACHE" }).reason).toBe(
      "busy",
    );
  });
});

describe("Australia/Melbourne presentation check on Obsidian and in-memory surfaces", () => {
  test("passes matching Melbourne time on Obsidian info callout and in-memory generated callout and flags minute mismatch", () => {
    const writtenAt = "2026-12-01T00:15:00.000Z";
    const melbourneObsidian = renderCalloutBlock(
      "The story so far",
      normalizePlainBlock(
        "### The story so far\n- **Next:** Nothing booked yet",
      ),
      { kind: "generated", rebuiltAt: "2026-12-01T11:15" },
    );
    expect(melbourneObsidian).toContain(
      "> [!info] The story so far · rebuilt nightly, last 1 Dec 11:15 am",
    );

    const storyKey = blockKeyFromHeading("The story so far");
    const obsidianNote = {
      recordId: "person_ada",
      section: "Relationship",
      location: { label: "wiki/people/ada.md", href: null },
      revision: surfaceRevision(),
      context: { title: "Ada", headerFields: {}, headings: [] },
      blocks: [],
      findings: [],
    };
    const basePair = {
      block: {
        handle: nativeBlockHandle(),
        adapterKey: null,
        key: storyKey,
        plain: normalizePlainBlock("### The story so far"),
        sealedText: "",
        appearance: {
          kind: "callout" as const,
          callout: "info",
          titleNote: "rebuilt nightly, last 1 Dec 11:15 am",
          folded: false,
          hasClosingLine: false,
        },
      },
      entry: {
        recordId: "person_ada",
        section: "Relationship",
        blockKey: storyKey,
        version: 1,
        seal: "s",
        fields: "",
        writtenAt,
        route: "brief refresh",
        operationId: "op-1",
        adapterKey: null,
        state: "in-note" as const,
        plainText: null,
      },
    };
    expect(
      surfaceFindingsForSection(
        obsidianNote,
        [basePair],
        "Australia/Melbourne",
      ),
    ).toEqual([]);
    expect(
      surfaceFindingsForSection(
        obsidianNote,
        [
          {
            ...basePair,
            block: {
              ...basePair.block,
              appearance: {
                ...basePair.block.appearance,
                titleNote: "rebuilt nightly, last 1 Dec 11:16 am",
              },
            },
          },
        ],
        "Australia/Melbourne",
      ).map((f) => f.kind),
    ).toEqual(["presentation"]);

    const memoryPair = {
      ...basePair,
      block: {
        ...basePair.block,
        appearance: {
          kind: "callout" as const,
          callout: "generated",
          titleNote: "2026-12-01T11:15",
          folded: false,
          hasClosingLine: false,
        },
      },
    };
    expect(
      surfaceFindingsForSection(
        obsidianNote,
        [memoryPair],
        "Australia/Melbourne",
      ),
    ).toEqual([]);
    expect(
      surfaceFindingsForSection(
        obsidianNote,
        [
          {
            ...memoryPair,
            block: {
              ...memoryPair.block,
              appearance: {
                ...memoryPair.block.appearance,
                titleNote: "2026-12-01T00:15",
              },
            },
          },
        ],
        "Australia/Melbourne",
      ).map((f) => f.kind),
    ).toEqual(["presentation"]);
  });
});

describe("family check view: real end-to-end checks, footer, legacy/hand-kept, read-only store, and zero extra reads", () => {
  test("reports view-differs without duplicate seal on 1-char edit, with single rule footer, read-only SQLite, and zero extra surface.read calls", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const rows = writeWeeklyLog(wiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "commitment",
        what: "Send the book link",
        event: "2026-12-10",
      }),
    ]);
    const noteLabel = await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "Australia/Melbourne",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows,
      storeArrival: 0,
      birthdays: [{ date: "2026-12-18", source: "google" }],
    });

    let readCount = 0;
    const countingSurface = (args: {
      readonly wikiRoot: string;
      readonly families: readonly string[];
    }): NoteSurface => {
      const inner = obsidianNoteSurface(args);
      return {
        ...inner,
        read: (recordId, section, options) => {
          readCount += 1;
          return inner.read(recordId, section, options);
        },
      };
    };

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: testRelationshipSettings("Australia/Melbourne"),
      commandOwnedSections: ["Relationship"],
      calendar: {
        timeZone: "Australia/Melbourne",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
      noteSurface: countingSurface,
    });

    const cleanRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanRun.kind).toBe("envelope");
    if (cleanRun.kind !== "envelope") return;
    expect(readFamilyCheckFindings(cleanRun.envelope.result.data)).toEqual([]);
    const readsWithView = readCount;

    readCount = 0;
    const baselineCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: false,
      relationship: testRelationshipSettings("Australia/Melbourne"),
      commandOwnedSections: ["Relationship"],
      calendar: {
        timeZone: "Australia/Melbourne",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
      noteSurface: countingSurface,
    });
    await baselineCli.inProcess(["family", "check", "--wiki", wiki]);
    expect(readsWithView).toBe(readCount);

    const notePath = join(wiki, noteLabel);
    const original = readFileSync(notePath, "utf8");
    writeFileSync(
      notePath,
      original.replace("Send the book link", "Send the book link!"),
    );

    const editedRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(editedRun.kind).toBe("envelope");
    if (editedRun.kind !== "envelope") return;
    const editedFindings = readFamilyCheckFindings(
      editedRun.envelope.result.data,
    );
    expect(editedFindings.filter((f) => f.check === "view")).toHaveLength(1);
    expect(editedFindings.filter((f) => f.check === "seal")).toEqual([]);
    const viewFinding = editedFindings.find((f) => f.check === "view");
    expect(viewFinding?.kind).toBe("view-differs");
    expect(
      (viewFinding?.detail.split("\n")[0] ?? "").length,
    ).toBeLessThanOrEqual(120);
    expect(viewFinding?.detail).toContain(
      "brief refresh --record person_ada_example --rescue",
    );

    const plainRun = runFixtureProcess(
      stateHome,
      ["family", "check", "--wiki", wiki],
      {
        ingestion: true,
        extraEnv: {
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "Australia/Melbourne",
        },
      },
    );
    expect(plainRun.exitCode).toBe(0);
    expect(plainRun.stdout.split(sectionSealRuleLine).length - 1).toBe(1);

    const storePath = storeSelectionIn(stateHome).path;
    chmodSync(storePath, 0o444);
    try {
      const readOnlyCheck = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(readOnlyCheck.kind).toBe("envelope");
      if (readOnlyCheck.kind === "envelope") {
        expect(readOnlyCheck.exitCode).toBe(0);
      }
      const histRead = readStoreItemsThrough({
        selection: storeSelectionIn(stateHome),
        wikiRoot: wiki,
        maxArrival: mustArrival(0),
      });
      expect(histRead.kind).toBe("ready");
    } finally {
      chmodSync(storePath, 0o644);
    }
  });

  test("legacy sealed brief, hand-kept blocks, store-behind, and omitted option produce zero view findings", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: [],
      storeArrival: 0,
      legacyRead: "2026-04-02",
    });

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const legacyRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(legacyRun.kind).toBe("envelope");
    if (legacyRun.kind === "envelope") {
      expect(
        readFamilyCheckFindings(legacyRun.envelope.result.data).filter(
          (f) => f.check === "view",
        ),
      ).toEqual([]);
    }

    const storeBehindHome = newStateHome();
    const storeBehindWiki = ingestionWiki();
    await seedGeneratedBlocksOnDisk({
      wiki: storeBehindWiki,
      stateHome: storeBehindHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: [],
      storeArrival: 5,
    });
    const behindCli = fixtureWiki({
      environment: { XDG_STATE_HOME: storeBehindHome },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const behindRun = await behindCli.inProcess([
      "family",
      "check",
      "--wiki",
      storeBehindWiki,
    ]);
    expect(behindRun.kind).toBe("envelope");
    if (behindRun.kind === "envelope") {
      expect(
        readFamilyCheckFindings(behindRun.envelope.result.data).filter(
          (f) => f.check === "view",
        ),
      ).toEqual([]);
    }

    const noRelCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
    });
    const noRelRun = await noRelCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(noRelRun.kind).toBe("envelope");
    if (noRelRun.kind === "envelope") {
      expect(
        readFamilyCheckFindings(noRelRun.envelope.result.data).filter(
          (f) => f.check === "view",
        ),
      ).toEqual([]);
    }

    const memSurface = memoryNoteSurface({
      records: [
        {
          recordId: "person_ada",
          family: "person",
          location: { label: "wiki/people/ada.md", href: null },
          headerFields: { title: "Ada" },
          sections: {
            Relationship: [
              {
                key: "The story so far",
                plain: normalizePlainBlock(
                  "### The story so far\n- **Next:** Hand-kept brief",
                ),
              },
            ],
          },
        },
      ],
    });
    const handKeptCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
      noteSurface: () => memSurface,
    });
    const handKeptRun = await handKeptCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(handKeptRun.kind).toBe("envelope");
    if (handKeptRun.kind === "envelope") {
      expect(
        readFamilyCheckFindings(handKeptRun.envelope.result.data).filter(
          (f) => f.check === "view",
        ),
      ).toEqual([]);
    }
  });
});
