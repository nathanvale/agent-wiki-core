import { basename, dirname, resolve } from "node:path";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import type {
  NoteSurfaceFactory,
  PublishSectionOutcome,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionHeading,
  SectionRead,
  SectionReadOutcome,
  SectionWrite,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import { readBoundedUtf8File } from "../../shared/bounded-file.ts";
import type { DeclaredCalendar } from "../../shared/calendar/rules.ts";
import { resolveRequiredItemStore } from "../../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import type { readReopenRequest } from "../../shared/item-store/reopen-requests.ts";
import {
  type IsoInstant,
  type OperationId,
  type ReopenReason,
  parseIsoInstant,
} from "../../shared/item-store/reopen-requests/rules.ts";
import {
  type ChapterKey,
  parseChapterKey,
} from "../../shared/item-store/rules.ts";
import {
  type StoreRefusalAnswer,
  storeReadRefusalAnswer,
  storeRefusalFromFault,
} from "../../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import {
  type MatchedSectionEntries,
  sealOfBlock,
} from "../../shared/section-seals.ts";
import { resolveRecordForPlan } from "../plan-prepare.ts";
import {
  type ApprovedBlockEntry,
  type RevisionNoteBlockState,
  resolveApprovedChapterForRevision,
} from "../revisions/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import {
  type ChapterReopenData,
  type ReopenCommandMode,
  parseReopenReason,
  reasonFileLimitBytes,
} from "./rules.ts";

type StateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction"
>;

export type ChapterReopenCommandOptions = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly families: readonly string[];
  readonly state: StateHandle;
  readonly relationship: RelationshipSettings;
  readonly calendar: Pick<DeclaredCalendar, "read">;
  readonly noteSurface: NoteSurfaceFactory;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
  readonly readSection: (
    access: SectionAccess,
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
  ) => Promise<SectionReadOutcome>;
  readonly publishSection: (
    access: SectionAccess,
    write: SectionWrite,
  ) => PublishSectionOutcome;
  readonly matchedEntriesOf: (
    section: SectionRead,
  ) => MatchedSectionEntries | null;
};

export type ReopenFailure =
  | StoreRefusalAnswer
  | { readonly kind: "precondition"; readonly message: string }
  | {
      readonly kind: "unavailable";
      readonly message: string;
      readonly retryAfterMs: number | null;
    }
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly fault: SurfaceFault;
    };

export type ParsedReopenInput = {
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly nowIso: IsoInstant;
  readonly mode:
    | { readonly kind: "because-file"; readonly reason: ReopenReason }
    | { readonly kind: "from-edit" }
    | { readonly kind: "dismiss" };
};

export type ParseReopenInputOutcome =
  | { readonly ok: true; readonly input: ParsedReopenInput }
  | { readonly ok: false; readonly message: string };

export function parseReopenInputs(params: {
  readonly rawRecordId: string;
  readonly rawReference: string;
  readonly mode: ReopenCommandMode;
  readonly options: ChapterReopenCommandOptions;
}): ParseReopenInputOutcome {
  const recordId = params.rawRecordId.trim();
  if (recordId === "") {
    return {
      ok: false,
      message:
        "Record ID cannot be blank. Repair: pass --record a non-empty record_id and run chapter reopen again.",
    };
  }
  const chapterKey = parseChapterKey(params.rawReference.trim());
  if (chapterKey === null) {
    return {
      ok: false,
      message:
        "Chapter reference must be a yyyy-mm chapter key. Repair: pass --reference <yyyy-mm> and run chapter reopen again.",
    };
  }
  const clockOutcome = params.options.calendar.read();
  if (!clockOutcome.ok) {
    return { ok: false, message: clockOutcome.message };
  }
  const nowIso = parseIsoInstant(clockOutcome.instant.toISOString());
  if (nowIso === null) {
    return {
      ok: false,
      message:
        "The wiki calendar did not return a valid ISO timestamp. Repair: check the wiki calendar and run chapter reopen again.",
    };
  }
  if (params.mode.kind !== "because-file") {
    return {
      ok: true,
      input: { recordId, chapterKey, nowIso, mode: params.mode },
    };
  }
  const rawPath = params.mode.path.trim();
  if (rawPath === "") {
    return {
      ok: false,
      message:
        "Reason file path cannot be blank. Repair: pass --because-file one regular UTF-8 file and run chapter reopen again.",
    };
  }
  const absolute = resolve(rawPath);
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    reasonFileLimitBytes,
    { rejectBom: true },
  );
  if (!read.ok) {
    const message =
      read.reason === "utf8-bom"
        ? "The reopen reason file starts with a UTF-8 BOM. Repair: save the reason file as UTF-8 without a BOM and run chapter reopen again."
        : `The reopen reason file cannot be read (${read.reason}). Repair: pass --because-file one regular UTF-8 file of at most ${String(reasonFileLimitBytes)} bytes and run chapter reopen again.`;
    return { ok: false, message };
  }
  const reasonOutcome = parseReopenReason({
    rawText: read.text,
    labelWords: params.options.relationship.labelWords,
  });
  if (!reasonOutcome.ok) {
    return { ok: false, message: reasonOutcome.message };
  }
  return {
    ok: true,
    input: {
      recordId,
      chapterKey,
      nowIso,
      mode: { kind: "because-file", reason: reasonOutcome.reason },
    },
  };
}

export function mapSurfaceFault(fault: SurfaceFault): ReopenFailure {
  const storeRefusal = storeRefusalFromFault(fault);
  if (storeRefusal !== null) {
    const mapped = storeReadRefusalAnswer(storeRefusal);
    if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
      return mapped;
    }
  }
  if (fault.kind === "unavailable") {
    return {
      kind: "unavailable",
      message: surfaceRefusalMessage(fault),
      retryAfterMs: fault.retryAfterMs ?? null,
    };
  }
  if (fault.kind === "missing-record" || fault.kind === "ambiguous-record") {
    return { kind: "precondition", message: surfaceRefusalMessage(fault) };
  }
  return { kind: "refused", message: surfaceRefusalMessage(fault), fault };
}

export function mapStoreRefusal(
  refusal: Extract<
    ReturnType<typeof readReopenRequest>,
    { readonly kind: "refused" }
  >,
): ReopenFailure {
  const mapped = storeReadRefusalAnswer(refusal);
  if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
    return mapped;
  }
  if (refusal.reason === "busy" || refusal.reason === "not-writable") {
    return { kind: "unavailable", message: mapped.message, retryAfterMs: null };
  }
  return { kind: "precondition", message: mapped.message };
}

export function resolveStoreSelection(
  wikiRoot: string,
  options: ChapterReopenCommandOptions,
):
  | { readonly ok: true; readonly selection: ItemStoreSelection }
  | { readonly ok: false; readonly failure: ReopenFailure } {
  const resolved = resolveRequiredItemStore({
    cli: options.cli,
    environment: options.environment,
    wikiRoot,
  });
  if (resolved.kind === "refused") {
    return {
      ok: false,
      failure: { kind: "precondition", message: resolved.message },
    };
  }
  return { ok: true, selection: resolved.selection };
}

function approvedChapterRefusalMessage(
  reason: "folded" | "draft" | "hand-kept" | "unknown" | "invalid-entry",
  chapterKey: ChapterKey,
): string {
  switch (reason) {
    case "folded":
      return `Chapter ${chapterKey} has been folded out of the note and cannot be reopened. Repair: choose an approved chapter still in the note.`;
    case "draft":
      return `Chapter ${chapterKey} is still a draft and needs no reopen. Repair: edit the draft directly and apply it with chapter apply --draft.`;
    case "hand-kept":
      return `Chapter ${chapterKey} is a hand-kept chapter and needs no reopen. Repair: edit hand-kept chapters directly.`;
    case "unknown":
      return `Chapter ${chapterKey} was not found as an approved chapter in this record. Repair: check --reference <yyyy-mm> and run chapter reopen again.`;
    case "invalid-entry":
      return `Chapter ${chapterKey} has an invalid block entry in the item store. Repair: run family check and inspect the item store before retrying.`;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export type ReopenActionPlan = {
  readonly execute: (operationId: OperationId) => Promise<void>;
  readonly readBack: () => Promise<boolean>;
  readonly reply: () => {
    readonly message: string;
    readonly data: ChapterReopenData;
  };
  readonly failedAfterStart: () => boolean;
};

export type PrepareReopenOutcome =
  | { readonly ok: true; readonly plan: ReopenActionPlan }
  | { readonly ok: false; readonly failure: ReopenFailure };

export type ReadReopenChapterOutcome =
  | {
      readonly ok: true;
      readonly access: SectionAccess;
      readonly section: SectionRead;
      readonly listedFamily: string | null;
      readonly entry: ApprovedBlockEntry;
      readonly noteState: RevisionNoteBlockState;
    }
  | { readonly ok: false; readonly failure: ReopenFailure };

export async function readSectionAndChapter(params: {
  readonly wikiRoot: string;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly options: ChapterReopenCommandOptions;
}): Promise<ReadReopenChapterOutcome> {
  const { wikiRoot, recordId, chapterKey, options } = params;
  const access = options.sectionAccessFor(wikiRoot);
  const recordOutcome = await resolveRecordForPlan(
    access,
    recordId,
    options.families,
  );
  if (recordOutcome.kind === "refused") {
    return {
      ok: false,
      failure: { kind: "precondition", message: recordOutcome.message },
    };
  }
  if (recordOutcome.kind === "unavailable") {
    return { ok: false, failure: mapSurfaceFault(recordOutcome.fault) };
  }
  const sectionOutcome = await options.readSection(
    access,
    recordId,
    options.relationship.sectionHeading,
  );
  if (sectionOutcome.kind === "refused") {
    return { ok: false, failure: mapSurfaceFault(sectionOutcome.fault) };
  }
  const resolved = resolveApprovedChapterForRevision({
    section: sectionOutcome.section,
    matched: options.matchedEntriesOf(sectionOutcome.section),
    chapterKey,
    sealOf: sealOfBlock,
  });
  if (!resolved.ok) {
    return {
      ok: false,
      failure: {
        kind: "precondition",
        message: approvedChapterRefusalMessage(resolved.reason, chapterKey),
      },
    };
  }
  return {
    ok: true,
    access,
    section: sectionOutcome.section,
    listedFamily: recordOutcome.listedFamily,
    entry: resolved.entry,
    noteState: resolved.noteState,
  };
}
