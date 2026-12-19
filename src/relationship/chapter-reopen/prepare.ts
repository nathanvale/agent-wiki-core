import { basename, dirname, resolve } from "node:path";
import type { commonCauses } from "agent-cli-kernel";
import type {
  RecordId,
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import { readBoundedUtf8File } from "../../shared/bounded-file.ts";
import type { DeclaredCalendar } from "../../shared/calendar/rules.ts";
import { resolveRequiredItemStore } from "../../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import { readReopenRequest } from "../../shared/item-store/reopen-requests.ts";
import {
  type IsoInstant,
  type OperationId,
  type ReopenReason,
  type ReopenRequest,
  parseIsoInstant,
} from "../../shared/item-store/reopen-requests/rules.ts";
import {
  type ChapterKey,
  parseChapterKey,
} from "../../shared/item-store/rules.ts";
import {
  type StoreRefusalAnswer,
  type StoreRefusalInfo,
  storeReadRefusalAnswer,
} from "../../shared/item-store/store-refusals.ts";
import { sealOfBlock } from "../../shared/section-seals.ts";
import type { ChapterApplyCommandOptions } from "../chapter-apply/prepare.ts";
import { mapSurfaceFaultOutcome } from "../chapter-apply/settle.ts";
import { resolveRecordForPlan } from "../plan-prepare.ts";
import {
  type ApprovedBlockEntry,
  type RevisionNoteBlockState,
  resolveApprovedChapterForRevision,
} from "../revisions/rules.ts";
import {
  type ChapterReopenData,
  type ReopenCommandMode,
  parseReopenReason,
  reasonFileLimitBytes,
} from "./rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export type ChapterReopenCommandOptions = Pick<
  ChapterApplyCommandOptions,
  | "environment"
  | "suite"
  | "families"
  | "state"
  | "relationship"
  | "noteSurface"
  | "sectionAccessFor"
  | "readSection"
  | "publishSection"
  | "matchedEntriesOf"
> & {
  readonly cli: string;
  readonly calendar: Pick<DeclaredCalendar, "read">;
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
  readonly mode:
    | { readonly kind: "because-file"; readonly reason: ReopenReason }
    | { readonly kind: "from-edit" }
    | { readonly kind: "dismiss" };
};

type ParseReopenInputOutcome =
  | { readonly ok: true; readonly input: ParsedReopenInput }
  | { readonly ok: false; readonly message: string };

type ReadNowIsoOutcome =
  | { readonly ok: true; readonly nowIso: IsoInstant }
  | { readonly ok: false; readonly message: string };

export function readNowIso(
  calendar: Pick<DeclaredCalendar, "read">,
): ReadNowIsoOutcome {
  const clockOutcome = calendar.read();
  if (!clockOutcome.ok) {
    return { ok: false, message: clockOutcome.message };
  }
  const nowIso = parseIsoInstant(clockOutcome.instant.toISOString());
  if (nowIso === null) {
    return {
      ok: false,
      message: refusalLine({
        problem: "The wiki calendar did not return a valid ISO timestamp.",
        repair: "check the wiki calendar and run chapter reopen again.",
      }),
    };
  }
  return { ok: true, nowIso };
}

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
      message: refusalLine({
        problem: "Record ID cannot be blank.",
        repair:
          "pass --record a non-empty record_id and run chapter reopen again.",
      }),
    };
  }
  const chapterKey = parseChapterKey(params.rawReference.trim());
  if (chapterKey === null) {
    return {
      ok: false,
      message: refusalLine({
        problem: "Chapter reference must be a yyyy-mm chapter key.",
        repair: "pass --reference <yyyy-mm> and run chapter reopen again.",
      }),
    };
  }
  const clockOutcome = readNowIso(params.options.calendar);
  if (!clockOutcome.ok) {
    return clockOutcome;
  }
  if (params.mode.kind !== "because-file") {
    return {
      ok: true,
      input: { recordId, chapterKey, mode: params.mode },
    };
  }
  const rawPath = params.mode.path.trim();
  if (rawPath === "") {
    return {
      ok: false,
      message: refusalLine({
        problem: "Reason file path cannot be blank.",
        repair:
          "pass --because-file one regular UTF-8 file and run chapter reopen again.",
      }),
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
        ? refusalLine({
            problem: "The reopen reason file starts with a UTF-8 BOM.",
            repair:
              "save the reason file as UTF-8 without a BOM and run chapter reopen again.",
          })
        : refusalLine({
            problem: `The reopen reason file cannot be read (${read.reason}).`,
            repair: `pass --because-file one regular UTF-8 file of at most ${String(reasonFileLimitBytes)} bytes and run chapter reopen again.`,
          });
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
      mode: { kind: "because-file", reason: reasonOutcome.reason },
    },
  };
}

export function mapSurfaceFault(fault: SurfaceFault): ReopenFailure {
  return mapSurfaceFaultOutcome(fault);
}

export function reopenFailureAnswer(failure: ReopenFailure) {
  switch (failure.kind) {
    case "erasure-pending":
      return {
        causeCode: "DOMAIN_INGESTION_ERASURE_PENDING" as const,
        message: failure.message,
        data: { requestId: failure.requestId },
      };
    case "below-floor":
      return {
        causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR" as const,
        message: failure.message,
        data: null,
      };
    case "precondition":
      return {
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" as const satisfies keyof typeof commonCauses,
        message: failure.message,
        data: null,
      };
    case "unavailable":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE" as const,
        message: failure.message,
        data: { retryAfterMs: failure.retryAfterMs },
      };
    case "refused":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
        message: failure.message,
        data: { fault: failure.fault },
      };
    default: {
      const unhandled: never = failure;
      return unhandled;
    }
  }
}

export type StoreReadRefusal = ReturnType<typeof storeReadRefusalAnswer>;

export function captureStoreRefusal(
  refusal: StoreRefusalInfo,
): StoreReadRefusal {
  return storeReadRefusalAnswer(refusal);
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

export function readExistingReopenRequest(params: {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
}):
  | { readonly ok: true; readonly request: ReopenRequest | null }
  | { readonly ok: false; readonly failure: ReopenFailure } {
  const existing = readReopenRequest(params);
  if (existing.kind === "refused") {
    return { ok: false, failure: mapStoreRefusal(existing) };
  }
  return {
    ok: true,
    request: existing.kind === "ok" ? existing.value : null,
  };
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
    ...(options.suite === undefined ? {} : { suite: options.suite }),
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
      return refusalLine({
        problem: `Chapter ${chapterKey} has been folded out of the note and cannot be reopened.`,
        repair: "choose an approved chapter still in the note.",
      });
    case "draft":
      return refusalLine({
        problem: `Chapter ${chapterKey} is still a draft and needs no reopen.`,
        repair:
          "edit the draft directly and apply it with chapter apply --wiki <root> --record <id> --draft <path>.",
      });
    case "hand-kept":
      return refusalLine({
        problem: `Chapter ${chapterKey} is a hand-kept chapter and needs no reopen.`,
        repair: "edit hand-kept chapters directly.",
      });
    case "unknown":
      return refusalLine({
        problem: `Chapter ${chapterKey} was not found as an approved chapter in this record.`,
        repair: "check --reference <yyyy-mm> and run chapter reopen again.",
      });
    case "invalid-entry":
      return refusalLine({
        problem: `Chapter ${chapterKey} has an invalid block entry in the item store.`,
        repair:
          "run family check --wiki <root> and inspect the item store before retrying.",
      });
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export type ReopenActionPlan = {
  readonly execute: (
    operationId: OperationId,
    nowIso: IsoInstant,
  ) => Promise<void>;
  readonly readBack: () => Promise<boolean>;
  readonly reply: () => {
    readonly message: string;
    readonly data: ChapterReopenData;
  };
  readonly failedAfterStart: () => boolean;
  readonly storeRefusal: () => StoreReadRefusal | null;
};

export type PrepareReopenOutcome =
  | { readonly ok: true; readonly plan: ReopenActionPlan }
  | { readonly ok: false; readonly failure: ReopenFailure };

type ReadReopenChapterOutcome =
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
