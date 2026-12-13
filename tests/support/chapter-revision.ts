import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  type BlockEntry,
  type ObservedBlock,
  type SectionRead,
  nativeBlockHandle,
  surfaceRevision,
} from "../../src/note-surface/rules.ts";

export const chapterPlanPlainOmitFields = [
  "due",
  "dueOn",
  "skippedSpan",
  "counted",
  "contactEpisodes",
  "reflections",
  "rememberedLater",
  "items",
  "summaryNow",
  "readThrough",
  "evidenceBasis",
  "danglingLocators",
  "staleFacts",
  "uncitedFactRows",
  "withheldRows",
  "volumeStems[].chapterKeys",
  "volumeStems[].foldedChapters",
  "volumeStems[].volumeKey",
  "volumeStems[].provenancePrefix",
  "patternCandidates",
  "confirmedPatterns[].what",
  "confirmedPatterns[].refs",
  "confirmedPatterns[].evidence",
  "reconfirm[].kind",
  "reconfirm[].reference.kind",
  "sharedKinds",
  "forEarlierChapters",
  "questions",
  "archetypeFields",
  "lenses",
] as const;

function sha256Seal(text: string): string {
  return `v1:sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

function wrapApprovedCallout(
  heading: string,
  plainLines: readonly string[],
  blockId: string,
): string {
  const quoted = [
    `> [!success]- ${heading}`,
    ...plainLines.map((line) => (line === "" ? ">" : `> ${line}`)),
  ].join("\n");
  return `${quoted}\n\n${blockId}`;
}

export function independentSealOfNoteBlock(noteText: string): string {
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

export function sectionForChapter(input: {
  readonly heading: string;
  readonly summaryLine: string;
  readonly afterSummaryLines?: readonly string[];
  readonly claims?: readonly string[];
  readonly provenanceFields: string;
  readonly version?: number;
}): SectionRead {
  const plain = [
    `### ${input.heading}`,
    input.summaryLine,
    ...(input.afterSummaryLines ?? []),
    "",
    ...(input.claims ?? ["- Observed: Met for coffee in Lisbon."]),
  ].join("\n");
  const blockKey = input.heading.split(" · ")[0] ?? input.heading;
  const seal = `v1:sha256:${createHash("sha256").update(plain, "utf8").digest("hex")}`;
  const block: ObservedBlock = {
    key: blockKey,
    plain,
    sealedText: plain,
    appearance: { kind: "plain" },
    handle: nativeBlockHandle(),
    adapterKey: null,
  };
  const entry: BlockEntry = {
    seal,
    fields: input.provenanceFields,
    writtenAt: "2026-06-10T12:00:00Z",
    route: "chapter apply",
    version: input.version ?? 2,
  };
  return {
    note: {
      recordId: "person_ada",
      section: "Relationship",
      location: { label: "people/ada.md", href: null },
      revision: surfaceRevision(),
      context: {
        title: "Ada Mercer",
        headerFields: { family: "person", record_id: "person_ada" },
        headings: [{ name: "Relationship", hasContent: true }],
      },
      blocks: [block],
      findings: [],
    },
    entries: new Map([[blockKey, entry]]),
    leftNote: [],
    pending: null,
  };
}

export function seedRevisedChapterAndClosedRequest(input: {
  readonly storePath: string;
  readonly notePath: string;
  readonly revisionDay: string;
  readonly revisionReason: string;
  readonly revisedAfterLogRow: number;
}): { readonly v2NoteText: string } {
  const db = new Database(input.storePath, { create: false, readwrite: true });
  try {
    const v1Row = db
      .query<
        {
          readonly seal: string;
          readonly fields: string;
          readonly plain_text: string;
        },
        []
      >(
        "SELECT seal, fields, plain_text FROM block_entries WHERE record_id = 'person_ada' AND block_key = '2025-11 November' AND version = 1",
      )
      .get();
    if (v1Row === null) {
      throw new Error("Expected v1 2025-11 November block entry.");
    }
    const v2Heading = "2025-11 November · Seed swap clarified";
    const summaryRaw = v1Row.plain_text.split("\n")[1];
    if (summaryRaw === undefined || summaryRaw.trim() === "") {
      throw new Error(
        "Stored v1 2025-11 November block entry plain_text has no summary line on line 2. Repair: seed a complete v1 chapter block entry before calling seedRevisedChapterAndClosedRequest.",
      );
    }
    const v2BodyLines = [
      `${summaryRaw} · revised 10 Jun 2026`,
      `Revised because: ${input.revisionReason}`,
      "",
      "- Observed: Traded heirloom tomato seedlings after market.",
    ];
    const v2Plain = [`### ${v2Heading}`, ...v2BodyLines].join("\n");
    const v2Sealed = wrapApprovedCallout(v2Heading, v2BodyLines, "^c-2025-11");
    const v2Seal = sha256Seal(v2Sealed);
    const v2Fields = `${v1Row.fields}; revised ${input.revisionDay}; replaces ${v1Row.seal}`;

    db.query(
      "INSERT INTO block_entries (record_id, section, block_key, version, seal, fields, written_at, route, operation_id, state, adapter_key, plain_text) VALUES ('person_ada', 'Relationship', '2025-11 November', 2, ?, ?, '2026-06-10T12:00:00.000Z', 'chapter apply', 'op-seed-v2', 'in-note', '^c-2025-11', ?)",
    ).run(v2Seal, v2Fields, v2Plain);
    db.query(
      "INSERT INTO reopen_requests (record_id, chapter_key, state, reason, proposed_lines, target_seal, revised_after_log_row, opened_at, updated_at, closed_at, operation_id) VALUES ('person_ada', '2025-11', 'closed', ?, '', ?, ?, '2026-06-10T11:00:00.000Z', '2026-06-10T12:00:00.000Z', '2026-06-10T12:00:00.000Z', 'op-seed-v2') ON CONFLICT(record_id, chapter_key) DO UPDATE SET state = 'closed', reason = excluded.reason, target_seal = excluded.target_seal, revised_after_log_row = excluded.revised_after_log_row, updated_at = excluded.updated_at, closed_at = excluded.closed_at",
    ).run(input.revisionReason, v1Row.seal, input.revisedAfterLogRow);

    const noteText = readFileSync(input.notePath, "utf8");
    const startMarker = "<!-- BEGIN:agent-wiki-core-block 2025-11 November -->";
    const endMarker = "<!-- END:agent-wiki-core-block 2025-11 November -->";
    const startIdx = noteText.indexOf(startMarker);
    const endIdx = noteText.indexOf(endMarker);
    if (startIdx < 0 || endIdx < startIdx) {
      throw new Error("Expected 2025-11 November block markers in note.");
    }
    const updatedNote = `${noteText.slice(0, startIdx + startMarker.length)}\n${v2Sealed}\n${noteText.slice(endIdx)}`;
    writeFileSync(input.notePath, updatedNote, "utf8");
    return { v2NoteText: updatedNote };
  } finally {
    db.close();
  }
}
