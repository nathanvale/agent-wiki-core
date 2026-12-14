import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { wikiCoreFor } from "agent-wiki-core/commands";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import {
  type ObservedBlock,
  type SectionRead,
  nativeBlockHandle,
  surfaceRevision,
} from "../src/note-surface/rules.ts";
import { resolveApprovedChapterForRevision } from "../src/relationship/revisions/rules.ts";
import { readReopenRequest } from "../src/shared/item-store/reopen-requests.ts";
import { parseChapterKey } from "../src/shared/item-store/rules.ts";
import { createChapterApplyCli } from "./support/chapter-apply.ts";
import { stateHandleFor } from "./support/chapter-apply-settle.ts";
import {
  attendedEnvironment,
  copyBlockEntriesToStore,
  readRawReopenRows,
  runChapterReopenInProcess,
  setupApprovedChapterForReopen,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import {
  firstStoreId,
  newStateHome,
  readPragmaUserVersion,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root } from "./support/wiki.ts";

const formatSevenFixturePath = join(
  root,
  "tests",
  "fixtures",
  "ingestion",
  "format-seven-store",
  `${firstStoreId}.sqlite`,
);

function independentSealOfSealedBlock(noteText: string): string {
  const lines = noteText.split("\n");
  const start = lines.findIndex((line) => line.startsWith("> [!success]- "));
  if (start < 0) throw new Error("Expected approved chapter callout");
  let end = start;
  while (end + 1 < lines.length && (lines[end + 1] ?? "").startsWith(">")) {
    end += 1;
  }
  if ((lines[end + 1] ?? "") === "" && (lines[end + 2] ?? "").startsWith("^")) {
    end += 2;
  }
  const sealedText = lines.slice(start, end + 1).join("\n");
  const digest = createHash("sha256").update(sealedText, "utf8").digest("hex");
  return `v1:sha256:${digest}`;
}

describe("spec W AC 1 & AC 2: chapter reopen surface, v7 upgrade, open, and dismiss", () => {
  test("mounts chapter reopen only when both ingestion and relationship are enabled with a declared timeZone", () => {
    const stateHome = newStateHome();
    const both = wikiCoreFor("fixture-wiki", {
      repoRoot: root,
      environment: attendedEnvironment(),
      noteSurface: obsidianNoteSurface,
      calendar: { timeZone: "Europe/Lisbon" },
      ingestion: {
        sources: {
          chat: { channels: ["direct"] },
          reflection: { channels: ["journal"] },
        },
        kinds: {
          message: { text: false },
          "own-words": { text: { maxCharacters: 2000 } },
        },
        families: ["person"],
        ownWordsSource: "reflection",
        state: stateHandleFor(stateHome),
      },
      relationship: {
        ...defaultCombinedRelationshipSettings,
        writtenSources: ["chat"],
        reflectionSource: "reflection",
      },
    });
    const bothRoutes = both.map((c) => c.route.join(" "));
    expect(bothRoutes).toContain("chapter reopen");

    const ingestionOnly = wikiCoreFor("fixture-wiki", {
      repoRoot: root,
      environment: attendedEnvironment(),
      noteSurface: obsidianNoteSurface,
      calendar: { timeZone: "Europe/Lisbon" },
      ingestion: {
        sources: { chat: { channels: ["direct"] } },
        kinds: { message: { text: false } },
        families: ["person"],
        state: stateHandleFor(stateHome),
      },
    });
    expect(ingestionOnly.map((c) => c.route.join(" "))).not.toContain(
      "chapter reopen",
    );

    const relationshipOnly = wikiCoreFor("relationship-only", {
      repoRoot: root,
      environment: attendedEnvironment(),
      noteSurface: obsidianNoteSurface,
      calendar: { timeZone: "Europe/Lisbon" },
      relationship: defaultCombinedRelationshipSettings,
    });
    expect(relationshipOnly.map((c) => c.route.join(" "))).not.toContain(
      "chapter reopen",
    );
  });

  test("v7 fixture reads read-only with bytes unchanged, rolls back refused runs byte-identically, and upgrades to v8 on chapter reopen keeping all rows", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const stateHome = newStateHome();
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    const v7StorePath = storePathIn(stateHome, firstStoreId);
    copyFileSync(formatSevenFixturePath, v7StorePath);

    const dbRead = new Database(v7StorePath, { readonly: true });
    let revisionCountBefore: number;
    try {
      expect(readPragmaUserVersion(v7StorePath)).toBe(7);
      expect(
        dbRead
          .query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'reopen_requests'",
          )
          .get(),
      ).toBeNull();
      revisionCountBefore =
        dbRead
          .query<{ c: number }, []>("SELECT COUNT(*) AS c FROM revisions")
          .get()?.c ?? 0;
      expect(revisionCountBefore).toBeGreaterThan(0);
    } finally {
      dbRead.close();
    }

    const bytesBeforeReadOnly = readFileSync(v7StorePath);
    const chapterKey = parseChapterKey(fixture.chapterKey);
    expect(chapterKey).not.toBeNull();
    if (chapterKey === null) return;
    const roRead = readReopenRequest({
      selection: storeSelectionIn(stateHome, firstStoreId),
      recordId: "person_ada",
      chapterKey,
    });
    expect(roRead).toEqual({ kind: "ok", value: null });
    expect(Buffer.compare(readFileSync(v7StorePath), bytesBeforeReadOnly)).toBe(
      0,
    );

    const v7Cli = createChapterApplyCli({ stateHome });
    const refusedDismiss = await runChapterReopenInProcess(v7Cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--dismiss",
    ]);
    expect(refusedDismiss.exitCode, refusedDismiss.envelope.message).toBe(3);
    expect(refusedDismiss.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(Buffer.compare(readFileSync(v7StorePath), bytesBeforeReadOnly)).toBe(
      0,
    );
    expect(readPragmaUserVersion(v7StorePath)).toBe(7);

    copyBlockEntriesToStore(fixture.storePath, v7StorePath);

    const reasonPath = writeReasonFile(
      fixture.wiki,
      "Late reflection changed what the autumn visit meant.\n",
    );
    const opened = await runChapterReopenInProcess(v7Cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(opened.exitCode, opened.envelope.message).toBe(0);
    expect(readPragmaUserVersion(v7StorePath)).toBe(9);
    const dbAfter = new Database(v7StorePath, { readonly: true });
    try {
      const revisionsAfter =
        dbAfter
          .query<{ c: number }, []>("SELECT COUNT(*) AS c FROM revisions")
          .get()?.c ?? 0;
      expect(revisionsAfter).toBe(revisionCountBefore);
    } finally {
      dbAfter.close();
    }
    expect(readRawReopenRows(v7StorePath)).toHaveLength(1);
  });

  test("opens a reopen request with independent seal check, 0 note bytes changed, wiki-only scope, and idempotent retry", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const state = stateHandleFor(fixture.stateHome);
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const reasonText = "A later reflection clarified the November talk.";
    const reasonPath = writeReasonFile(fixture.wiki, `${reasonText}\n`);
    const expectedSeal = independentSealOfSealedBlock(fixture.cleanNoteText);

    const opened = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(opened.exitCode, opened.envelope.message).toBe(0);
    expect(opened.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(opened.envelope.result.effects.completed).toEqual([
      "reopen-request.write",
    ]);
    expect(
      Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
    ).toBe(0);

    const rows = readRawReopenRows(fixture.storePath);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      record_id: "person_ada",
      chapter_key: fixture.chapterKey,
      state: "open",
      reason: reasonText,
      proposed_lines: "",
      target_seal: expectedSeal,
      closed_at: null,
      revised_after_log_row: null,
    });

    const opId = rows[0]?.operation_id ?? "";
    const history = await state.history(opId);
    expect(history.ok).toBe(true);
    if (history.ok) {
      expect(
        history.history.scope.resources.map((r) => ({
          resource: r.resource,
          path: r.path,
        })),
      ).toEqual([{ resource: "wiki", path: fixture.wiki }]);
    }

    const repeat = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    const repeatData = readObject(
      repeat.envelope.result.data,
      "repeat reopen data",
      (record) => record,
    );
    expect(repeatData["status"]).toBe("unchanged");
  });

  test("dismisses open request, replies unchanged on second dismiss, and clears stale fields when reopened from closed", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const firstReason = writeReasonFile(
      fixture.wiki,
      "Initial reason before dismissal.",
      "first-reason.txt",
    );
    const opened = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--because-file",
      firstReason,
    ]);
    expect(opened.exitCode, opened.envelope.message).toBe(0);

    const dbSeed = new Database(fixture.storePath, {
      create: false,
      readwrite: true,
    });
    try {
      dbSeed
        .query(
          "UPDATE reopen_requests SET proposed_lines = 'stale proposed line' WHERE record_id = ? AND chapter_key = ?",
        )
        .run("person_ada", fixture.chapterKey);
    } finally {
      dbSeed.close();
    }

    const dismissed = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--dismiss",
    ]);
    expect(dismissed.exitCode, dismissed.envelope.message).toBe(0);
    expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("closed");

    const dbSeedLogRow = new Database(fixture.storePath, {
      create: false,
      readwrite: true,
    });
    try {
      dbSeedLogRow
        .query(
          "UPDATE reopen_requests SET revised_after_log_row = 7 WHERE record_id = ? AND chapter_key = ?",
        )
        .run("person_ada", fixture.chapterKey);
    } finally {
      dbSeedLogRow.close();
    }
    expect(readRawReopenRows(fixture.storePath)[0]?.revised_after_log_row).toBe(
      7,
    );

    const dismissedAgain = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--dismiss",
    ]);
    expect(dismissedAgain.exitCode, dismissedAgain.envelope.message).toBe(0);
    const againData = readObject(
      dismissedAgain.envelope.result.data,
      "second dismiss data",
      (record) => record,
    );
    expect(againData["status"]).toBe("unchanged");

    const secondReason = writeReasonFile(
      fixture.wiki,
      "Fresh reason after closing.",
      "second-reason.txt",
    );
    const reopened = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--because-file",
      secondReason,
    ]);
    expect(reopened.exitCode, reopened.envelope.message).toBe(0);
    const rowAfter = readRawReopenRows(fixture.storePath)[0];
    expect(rowAfter).toMatchObject({
      state: "open",
      reason: "Fresh reason after closing.",
      proposed_lines: "",
      closed_at: null,
      revised_after_log_row: null,
    });
    expect(
      Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
    ).toBe(0);
  });

  test("resolveApprovedChapterForRevision returns invalid-entry for malformed non-draft headings in both matched and missing branches", () => {
    const chapterKey = parseChapterKey("2025-11");
    if (chapterKey === null) throw new Error("Expected valid chapterKey");
    const seal =
      "v1:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const section: SectionRead = {
      note: {
        recordId: "person_ada",
        section: "Relationship",
        revision: surfaceRevision(),
        location: { label: "wiki/people/ada-mercer.md", href: null },
        context: { title: "Ada Mercer", headerFields: {}, headings: [] },
        blocks: [],
        findings: [],
      },
      entries: new Map(),
      leftNote: [],
      pending: null,
    };
    const malformedPlain = "### 2025-11 November · lowercase title\n\nBody.";
    const block: ObservedBlock = {
      key: "2025-11 November",
      plain: malformedPlain,
      sealedText: malformedPlain,
      appearance: { kind: "plain" },
      handle: nativeBlockHandle(),
      adapterKey: null,
    };
    const matchedMalformed = resolveApprovedChapterForRevision({
      section,
      chapterKey,
      sealOf: () => seal,
      matched: {
        matched: [
          {
            block,
            entry: {
              blockKey: "2025-11 November",
              seal,
              version: 1,
              fields: "approved 2025-12-01",
              plainText: malformedPlain,
            },
          },
        ],
        missing: [],
      },
    });
    expect(matchedMalformed).toEqual({ ok: false, reason: "invalid-entry" });

    const missingMalformed = resolveApprovedChapterForRevision({
      section,
      chapterKey,
      sealOf: () => seal,
      matched: {
        matched: [],
        missing: [
          {
            blockKey: "2025-11 November",
            seal,
            version: 1,
            fields: "approved 2025-12-01",
            plainText: "### 2025-11 November\n\nMissing moment separator.",
          },
        ],
      },
    });
    expect(missingMalformed).toEqual({ ok: false, reason: "invalid-entry" });
  });
});
