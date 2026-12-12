import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseErasureRequestId } from "../src/ingestion/erasure/rules.ts";
import { blockKeyFromPlainBlock } from "../src/note-surface/rules.ts";
import { obsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  pushAprilChatBatch,
} from "./support/chapter-apply.ts";
import {
  epochFloorPathIn,
  firstErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  blockPutArgv,
  chapterFields,
  draftChapterPlain,
} from "./support/relationship-recorded.ts";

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

const approved2025Q3Plain = [
  "### 2025-07 Q3 Jul to Sep · Rain on the ridge",
  "",
  "1 Jul to 30 Sep 2025 · 4 texts · no gaps · approved by Owner",
  "",
  "- Observed: We hiked together in the rain and shared soup.",
].join("\n");

const approved2025Q3Fields = chapterFields({
  window: "2025-07-01 to 2025-09-30 Australia/Sydney",
  counted: "4 texts",
  writtenEpisodes: "2",
  claimEvidence: "1: chat:1",
  approved: "2025-10-02 by Owner",
});

function stopErasureAfterPrepare(
  stateHome: string,
  requestIdText: string,
  record: string,
): void {
  const requestId = parseErasureRequestId(requestIdText);
  if (requestId === null) throw new Error("Invalid test requestId");
  try {
    runItemStoreErasure({
      selection: storeSelectionIn(stateHome, firstStoreId),
      operationId: "op-stop-after-prepare",
      mode: { kind: "erase", requestId, record, peopleListRows: [] },
      onStep: (mark) => {
        if (mark === "after-prepare-commit") {
          throw new Error("stop-after-prepare");
        }
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "stop-after-prepare") {
      return;
    }
    throw error;
  }
}

describe("spec K ticket 3 AC 4: chapter show refusals", () => {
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
          approved: null,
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
        expect(run.exitCode, run.envelope.message).not.toBe(0);
        expect(run.envelope.message).toMatch(item.expected);
      }
    }
  });

  test("refuses blank and unknown --record values", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const cli = showCli(stateHome);
    await pushAprilChatBatch(cli, wiki);

    const blankRun = await cli.inProcess([
      "chapter",
      "show",
      "--wiki",
      wiki,
      "--record",
      "   ",
      "--chapter-key",
      "2025-07",
    ]);
    expect(blankRun.kind).toBe("envelope");
    if (blankRun.kind === "envelope") {
      expect(blankRun.exitCode, blankRun.envelope.message).not.toBe(0);
      expect(blankRun.envelope.message).toMatch(/record id cannot be blank/i);
    }

    const unknownRun = await cli.inProcess([
      "chapter",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_unknown",
      "--chapter-key",
      "2025-07",
    ]);
    expect(unknownRun.kind).toBe("envelope");
    if (unknownRun.kind === "envelope") {
      expect(unknownRun.exitCode, unknownRun.envelope.message).not.toBe(0);
      expect(unknownRun.envelope.message).toMatch(/person_unknown/i);
    }
  });

  test("refuses with DOMAIN_INGESTION_ERASURE_PENDING and DOMAIN_INGESTION_STORE_BELOW_FLOOR", async () => {
    const pendingStateHome = newStateHome();
    const pendingWiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const pendingCli = showCli(pendingStateHome);
    await pushAprilChatBatch(pendingCli, pendingWiki);
    stopErasureAfterPrepare(
      pendingStateHome,
      firstErasureRequestId,
      "person_ada",
    );

    const pendingRun = await pendingCli.inProcess([
      "chapter",
      "show",
      "--wiki",
      pendingWiki,
      "--record",
      "person_ada",
      "--chapter-key",
      "2025-07",
    ]);
    expect(pendingRun.kind).toBe("envelope");
    if (pendingRun.kind === "envelope") {
      expect(pendingRun.exitCode, pendingRun.envelope.message).toBe(3);
      expect(pendingRun.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_ERASURE_PENDING",
      );
    }

    const floorStateHome = newStateHome();
    const floorWiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const floorCli = showCli(floorStateHome);
    await pushAprilChatBatch(floorCli, floorWiki);
    writeFileSync(
      epochFloorPathIn(floorStateHome, firstStoreId),
      "99\n",
      "utf8",
    );

    const floorRun = await floorCli.inProcess([
      "chapter",
      "show",
      "--wiki",
      floorWiki,
      "--record",
      "person_ada",
      "--chapter-key",
      "2025-07",
    ]);
    expect(floorRun.kind).toBe("envelope");
    if (floorRun.kind === "envelope") {
      expect(floorRun.exitCode, floorRun.envelope.message).toBe(3);
      expect(floorRun.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      );
    }
  });

  test("refuses an approved store entry with null plainText as plain-text-missing rather than draft-chapter", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const cli = showCli(stateHome);
    await pushAprilChatBatch(cli, wiki);
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: blockKeyFromPlainBlock(approved2025Q3Plain),
        plain: approved2025Q3Plain,
        appearance: "approved",
        fields: approved2025Q3Fields,
      }),
    );
    expect(put.kind).toBe("envelope");
    if (put.kind === "envelope") {
      expect(put.exitCode, put.envelope.message).toBe(0);
    }

    const storePath = storeSelectionIn(stateHome, firstStoreId).path;
    const database = new Database(storePath);
    try {
      database
        .query(
          "UPDATE block_entries SET plain_text = NULL WHERE record_id = ? AND section = ?",
        )
        .run("person_ada", "Relationship");
    } finally {
      database.close();
    }

    const run = await cli.inProcess([
      "chapter",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--chapter-key",
      "2025-07",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind === "envelope") {
      expect(run.exitCode, run.envelope.message).not.toBe(0);
      expect(run.envelope.message).toContain("plain-text-missing");
      expect(run.envelope.message).not.toMatch(/draft chapter/i);
    }
  });

  test("propagates surface.read refusal instead of reporting unknown-chapter-key", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const baseCli = showCli(stateHome);
    await pushAprilChatBatch(baseCli, wiki);

    const refusingCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      calendar: {
        timeZone: "Australia/Sydney",
        clock: () => new Date("2026-01-02T10:00:00Z"),
      },
      noteSurface: (mount) => {
        const inner = obsidianNoteSurface(mount);
        return {
          ...inner,
          read: () =>
            Promise.resolve({
              kind: "refused",
              fault: {
                kind: "unavailable",
                repair:
                  "Simulated note read outage. Repair: retry once the note surface is available.",
              },
            }),
        };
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

    const run = await refusingCli.inProcess([
      "chapter",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--chapter-key",
      "2025-07",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind === "envelope") {
      expect(run.exitCode, run.envelope.message).not.toBe(0);
      expect(run.envelope.message).toContain("Simulated note read outage.");
      expect(run.envelope.message).toContain("Repair:");
      expect(run.envelope.message).not.toMatch(/no approved chapter/i);
    }
  });

  test("emits exactly one Repair clause when a record volume file is a symlink", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const cli = showCli(stateHome);
    await pushAprilChatBatch(cli, wiki);

    const targetFile = join(wiki, "wiki/people/ada-mercer.md");
    const symlinkVolume = join(wiki, "wiki/people/ada-mercer-2025.md");
    symlinkSync(targetFile, symlinkVolume);

    const run = await cli.inProcess([
      "chapter",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--chapter-key",
      "2025-07",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind === "envelope") {
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.message).toContain("symbolic-link");
      expect(run.envelope.message.match(/Repair:/g)).toHaveLength(1);
    }
  });

  test("adds a single Repair prefix when an unavailable record fault carries a plain sentence", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const baseCli = showCli(stateHome);
    await pushAprilChatBatch(baseCli, wiki);

    const refusingCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      calendar: {
        timeZone: "Australia/Sydney",
        clock: () => new Date("2026-01-02T10:00:00Z"),
      },
      noteSurface: (mount) => {
        const inner = obsidianNoteSurface(mount);
        return {
          ...inner,
          list: async function* () {
            for await (const entry of inner.list()) {
              if (entry.kind === "record" && entry.recordId === "person_ada") {
                yield {
                  kind: "refused",
                  recordId: entry.recordId,
                  fault: {
                    kind: "unavailable",
                    repair:
                      "Restore the missing volume file and run chapter show again.",
                  },
                };
                continue;
              }
              yield entry;
            }
          },
        };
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

    const run = await refusingCli.inProcess([
      "chapter",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--chapter-key",
      "2025-07",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind === "envelope") {
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.message).toBe(
        'Record "person_ada" could not be read. Repair: Restore the missing volume file and run chapter show again.',
      );
      expect(run.envelope.message.match(/Repair:/g)).toHaveLength(1);
    }
  });
});
