import { readBlockMarkers } from "../../block-marker/rules.ts";
import { placementOf } from "../../family-table/rules.ts";
import type { FamilyTable } from "../../family-table/rules.ts";
import type { RecordId, SurfaceFault } from "../../note-surface/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import { bodyOf } from "../../shared/rules.ts";
import type { Note } from "../../shared/rules.ts";
import { firstHeading, isRecordId, recordIdFromTitle } from "../rules.ts";

export type RecordIdGrant = {
  readonly notePath: string;
  readonly recordId: RecordId;
  readonly family: string;
};

export type RecordIdRefusalCode =
  | "record-id-not-assignable"
  | "record-id-held"
  | "record-id-lost";

type RecordIdRefusal = {
  readonly code: RecordIdRefusalCode;
  readonly message: string;
};

export type RecordIdGrantHeader =
  | { readonly kind: "ok" }
  | { readonly kind: "none" }
  | { readonly kind: "invalid"; readonly detail: string };

type RecordIdGrantFiledRecords = {
  readonly records: ReadonlyMap<
    RecordId,
    { readonly location: { readonly label: string } }
  >;
  readonly holders: ReadonlyMap<RecordId, string>;
  readonly shared: ReadonlySet<RecordId>;
  readonly refused: ReadonlyMap<RecordId, SurfaceFault>;
};

type RecordIdGrantOutcome =
  | { readonly kind: "granted"; readonly grant: RecordIdGrant }
  | { readonly kind: "complete"; readonly recordId: RecordId }
  | { readonly kind: "refused"; readonly refusal: RecordIdRefusal };

function refused(
  code: RecordIdRefusalCode,
  problem: string,
  repair: string,
): Extract<RecordIdGrantOutcome, { readonly kind: "refused" }> {
  return {
    kind: "refused",
    refusal: {
      code,
      message: refusalLine({ problem, repair }),
    },
  };
}

function checkPlacement(
  notePath: string,
  table: FamilyTable,
):
  | { readonly ok: true; readonly family: string }
  | { readonly ok: false; readonly outcome: RecordIdGrantOutcome } {
  if (!notePath.endsWith(".md")) {
    return {
      ok: false,
      outcome: refused(
        "record-id-not-assignable",
        `Target "${notePath}" is not a Markdown (.md) note directly in a family folder.`,
        "pass a .md note placed directly inside a declared family folder and run note record-id plan again.",
      ),
    };
  }
  const placement = placementOf({ path: notePath, family: null }, table);
  if (placement.kind !== "family-folder") {
    return {
      ok: false,
      outcome: refused(
        "record-id-not-assignable",
        `Note "${notePath}" is not placed directly in a family folder (${placement.kind}).`,
        "move or file the note directly inside a declared family folder and run note record-id plan again.",
      ),
    };
  }
  const relativeInsideFolder = notePath.slice(placement.folder.length);
  if (relativeInsideFolder.includes("/")) {
    return {
      ok: false,
      outcome: refused(
        "record-id-not-assignable",
        `Note "${notePath}" is nested inside "${placement.folder}" and not placed directly in a family folder.`,
        `move the note directly into "${placement.folder}" and run note record-id plan again.`,
      ),
    };
  }
  return { ok: true, family: placement.expectedFamily };
}

function checkHeaderAndFamily(
  note: Note,
  header: RecordIdGrantHeader,
  expectedFamily: string,
): RecordIdGrantOutcome | null {
  switch (header.kind) {
    case "none":
      return refused(
        "record-id-not-assignable",
        `Note "${note.path}" has no header block.`,
        "add YAML header fields between --- lines and run note record-id plan again.",
      );
    case "invalid":
      return refused(
        "record-id-not-assignable",
        `Note "${note.path}" has an invalid header (${header.detail}).`,
        "fix the YAML header syntax and run note record-id plan again.",
      );
    case "ok":
      break;
    default: {
      const unhandled: never = header;
      return unhandled;
    }
  }
  if (Object.hasOwn(note.headerFields, "family")) {
    const rawFamily = note.headerFields["family"];
    if (rawFamily !== expectedFamily) {
      return refused(
        "record-id-not-assignable",
        `Note "${note.path}" has a family header mismatch: header names ${JSON.stringify(rawFamily)} while its folder expects "${expectedFamily}".`,
        `set family: ${expectedFamily} or move the note to its matching family folder and run note record-id plan again.`,
      );
    }
  }
  return null;
}

function checkReading(note: Note): RecordIdGrantOutcome | null {
  const reading = note.recordIdReading;
  switch (reading.kind) {
    case "id":
      return { kind: "complete", recordId: reading.recordId };
    case "blank":
      return refused(
        "record-id-not-assignable",
        `Note "${note.path}" has a blank record_id header field.`,
        "remove the blank record_id line by hand or restore its record ID, then run note record-id plan again.",
      );
    case "unclear":
      return refused(
        "record-id-not-assignable",
        `Note "${note.path}" has an unreadable or malformed record_id header field.`,
        "fix or remove the malformed record_id field by hand and run note record-id plan again.",
      );
    case "absent":
      return null;
    default: {
      const unhandled: never = reading;
      return unhandled;
    }
  }
}

function singleQuoteForShell(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function checkLostRecordId(note: Note): RecordIdGrantOutcome | null {
  const markers = readBlockMarkers(bodyOf(note), 0);
  if (markers.markers.length === 0) return null;
  const quotedPath = singleQuoteForShell(note.path);
  return refused(
    "record-id-lost",
    `Note "${note.path}" has no record_id line but carries agent-wiki-core-block markers; no route derives a new ID for this note.`,
    `for a lost line, run git log --follow -p -S 'record_id:' -- ${quotedPath} and restore the record_id line in Obsidian; for a copy, remove the copied marker lines in Obsidian and run note record-id plan again.`,
  );
}

function resolveTitleForGrant(
  note: Note,
):
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly outcome: RecordIdGrantOutcome } {
  if (Object.hasOwn(note.headerFields, "title")) {
    const rawTitle = note.headerFields["title"];
    if (typeof rawTitle !== "string") {
      return {
        ok: false,
        outcome: refused(
          "record-id-not-assignable",
          `Note "${note.path}" has a non-string title header field (${rawTitle === null ? "null" : Array.isArray(rawTitle) ? "list" : typeof rawTitle}).`,
          "write title as a single-line string in the header and run note record-id plan again.",
        ),
      };
    }
    const trimmed = rawTitle.trim();
    if (trimmed !== "") {
      return { ok: true, title: trimmed };
    }
  }
  const heading = firstHeading(note.text);
  if (heading !== null && heading.trim() !== "") {
    return { ok: true, title: heading.trim() };
  }
  return {
    ok: false,
    outcome: refused(
      "record-id-not-assignable",
      `Note "${note.path}" has no derivable ID (no title or level-one heading).`,
      "add a title header field or level-one heading with ASCII letters or digits and run note record-id plan again.",
    ),
  };
}

function checkHolders(
  recordId: RecordId,
  filed: RecordIdGrantFiledRecords,
  reserved: ReadonlyMap<RecordId, string>,
): RecordIdGrantOutcome | null {
  const existingHolder =
    filed.records.get(recordId)?.location.label ?? filed.holders.get(recordId);
  if (existingHolder !== undefined) {
    return refused(
      "record-id-held",
      `Derived record ID "${recordId}" is already held by "${existingHolder}".`,
      "retitle one of the notes or resolve the duplicate holder, then run note record-id plan again.",
    );
  }
  if (filed.shared.has(recordId)) {
    return refused(
      "record-id-held",
      `Derived record ID "${recordId}" is shared by multiple filed notes.`,
      "resolve the duplicate record_id in the wiki and run note record-id plan again.",
    );
  }
  const unclear = filed.refused.get(recordId);
  if (unclear !== undefined) {
    return refused(
      "record-id-held",
      `Derived record ID "${recordId}" is blocked by an unclear note (${unclear.repair}).`,
      "repair the unclear note's record_id header field and run note record-id plan again.",
    );
  }
  const reservedBy = reserved.get(recordId);
  if (reservedBy !== undefined) {
    return refused(
      "record-id-held",
      `Derived record ID "${recordId}" was already reserved earlier in this plan by "${reservedBy}".`,
      "retitle one of the colliding notes and run note record-id plan again.",
    );
  }
  return null;
}

export function grantRecordId(input: {
  readonly note: Note;
  readonly header: RecordIdGrantHeader;
  readonly table: FamilyTable;
  readonly filed: RecordIdGrantFiledRecords;
  readonly reserved: ReadonlyMap<RecordId, string>;
}): RecordIdGrantOutcome {
  const placement = checkPlacement(input.note.path, input.table);
  if (!placement.ok) return placement.outcome;

  const headerRefusal = checkHeaderAndFamily(
    input.note,
    input.header,
    placement.family,
  );
  if (headerRefusal !== null) return headerRefusal;

  const readingOutcome = checkReading(input.note);
  if (readingOutcome !== null) return readingOutcome;

  const lostOutcome = checkLostRecordId(input.note);
  if (lostOutcome !== null) return lostOutcome;

  const titleOutcome = resolveTitleForGrant(input.note);
  if (!titleOutcome.ok) return titleOutcome.outcome;

  const derived = recordIdFromTitle({
    family: placement.family,
    title: titleOutcome.title,
  });
  if (!derived.ok || !isRecordId(derived.recordId)) {
    return refused(
      "record-id-not-assignable",
      `Note "${input.note.path}" has no derivable ID from title ${JSON.stringify(titleOutcome.title)}.`,
      "give the note a title containing at least one ASCII letter or digit and run note record-id plan again.",
    );
  }

  const holderRefusal = checkHolders(
    derived.recordId,
    input.filed,
    input.reserved,
  );
  if (holderRefusal !== null) return holderRefusal;

  return {
    kind: "granted",
    grant: {
      notePath: input.note.path,
      recordId: derived.recordId,
      family: placement.family,
    },
  };
}
