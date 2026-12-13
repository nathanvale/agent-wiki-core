import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import {
  closeReopenRequest,
  openReopenRequest,
  readOpenReopenRequestForRecord,
  readReopenRequest,
} from "../../shared/item-store/reopen-requests.ts";
import type {
  ReopenReason,
  ReopenRequest,
} from "../../shared/item-store/reopen-requests/rules.ts";
import type { StoreRefusalAnswer } from "../../shared/item-store/store-refusals.ts";
import {
  type ChapterReopenCommandOptions,
  type ParsedReopenInput,
  type PrepareReopenOutcome,
  type ReopenActionPlan,
  captureStoreRefusal,
  mapStoreRefusal,
  readExistingReopenRequest,
  readSectionAndChapter,
} from "./prepare.ts";

function confirmReopenReadBack(
  selection: ItemStoreSelection,
  input: ParsedReopenInput,
  matches: (request: ReopenRequest) => boolean,
): Promise<boolean> {
  const check = readReopenRequest({
    selection,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
  });
  return Promise.resolve(
    check.kind === "ok" && check.value !== null && matches(check.value),
  );
}

function unchangedReopenPlan(params: {
  readonly readBack: () => Promise<boolean>;
  readonly reply: ReopenActionPlan["reply"];
}): PrepareReopenOutcome {
  return {
    ok: true,
    plan: {
      execute: () => Promise.resolve(),
      readBack: params.readBack,
      reply: params.reply,
      failedAfterStart: () => false,
      storeRefusal: () => null,
    },
  };
}

export async function prepareOpenReopen(params: {
  readonly wikiRoot: string;
  readonly input: ParsedReopenInput;
  readonly reason: ReopenReason;
  readonly selection: ItemStoreSelection;
  readonly options: ChapterReopenCommandOptions;
}): Promise<PrepareReopenOutcome> {
  const { wikiRoot, input, reason, selection, options } = params;
  const loaded = await readSectionAndChapter({
    wikiRoot,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
    options,
  });
  if (!loaded.ok) return loaded;
  if (loaded.section.pending !== null) {
    return {
      ok: false,
      failure: { kind: "precondition", message: loaded.section.pending.repair },
    };
  }
  if (loaded.noteState.kind === "seal-broken") {
    return {
      ok: false,
      failure: {
        kind: "precondition",
        message: `Chapter ${input.chapterKey} has a broken seal. Repair: run chapter reopen --record ${input.recordId} --reference ${input.chapterKey} --from-edit first to preserve the edit and restore the sealed chapter.`,
      },
    };
  }
  if (loaded.noteState.kind === "missing") {
    return {
      ok: false,
      failure: {
        kind: "precondition",
        message: `Chapter ${input.chapterKey} is missing from the note. Repair: run chapter apply --repair --record ${input.recordId} first to restore the approved chapter.`,
      },
    };
  }
  const openOther = readOpenReopenRequestForRecord({
    selection,
    recordId: input.recordId,
  });
  if (openOther.kind === "refused") {
    return { ok: false, failure: mapStoreRefusal(openOther) };
  }
  if (
    openOther.kind === "ok" &&
    openOther.value !== null &&
    openOther.value.chapterKey !== input.chapterKey
  ) {
    return {
      ok: false,
      failure: {
        kind: "precondition",
        message: `Record ${input.recordId} already has an open reopen request for chapter ${openOther.value.chapterKey}. Repair: complete or dismiss that request before reopening chapter ${input.chapterKey}.`,
      },
    };
  }
  const existing = readExistingReopenRequest({
    selection,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
  });
  if (!existing.ok) return existing;
  const existingRequest = existing.request;
  const checkOpen = () =>
    confirmReopenReadBack(
      selection,
      input,
      (request) =>
        request.state === "open" &&
        request.reason === reason &&
        request.targetSeal === loaded.entry.seal,
    );
  if (existingRequest !== null && existingRequest.state === "open") {
    if (existingRequest.reason !== reason) {
      return {
        ok: false,
        failure: {
          kind: "precondition",
          message: `Chapter ${input.chapterKey} already has an open reopen request with a different reason. Repair: dismiss the open request with --dismiss before opening a new one.`,
        },
      };
    }
    return unchangedReopenPlan({
      readBack: checkOpen,
      reply: () => ({
        message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): unchanged.`,
        data: {
          status: "unchanged",
          record: input.recordId,
          chapterKey: input.chapterKey,
          requestState: "open",
          proposedLines: existingRequest.proposedLines,
        },
      }),
    });
  }

  let writeFailed = false;
  let storeRefusal: StoreRefusalAnswer | null = null;
  let outcomeStatus: "opened" | "unchanged" = "opened";
  let resultProposedLines: readonly string[] =
    existingRequest?.state === "proposed" ? existingRequest.proposedLines : [];
  return {
    ok: true,
    plan: {
      execute: (operationId) => {
        const written = openReopenRequest({
          selection,
          recordId: input.recordId,
          chapterKey: input.chapterKey,
          reason,
          targetSeal: loaded.entry.seal,
          nowIso: input.nowIso,
          operationId,
        });
        if (written.kind === "refused") {
          storeRefusal = captureStoreRefusal(written);
          writeFailed = true;
          return Promise.resolve();
        }
        if (written.value.kind === "refused") {
          writeFailed = true;
          return Promise.resolve();
        }
        outcomeStatus = written.value.kind;
        resultProposedLines = written.value.request.proposedLines;
        return Promise.resolve();
      },
      readBack: () => (writeFailed ? Promise.resolve(false) : checkOpen()),
      reply: () =>
        outcomeStatus === "unchanged"
          ? {
              message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): unchanged.`,
              data: {
                status: "unchanged",
                record: input.recordId,
                chapterKey: input.chapterKey,
                requestState: "open",
                proposedLines: resultProposedLines,
              },
            }
          : {
              message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): opened.`,
              data: {
                status: "opened",
                record: input.recordId,
                chapterKey: input.chapterKey,
                reason,
                proposedLines: resultProposedLines,
              },
            },
      failedAfterStart: () => writeFailed,
      storeRefusal: () => storeRefusal,
    },
  };
}

export function prepareCloseReopen(params: {
  readonly input: ParsedReopenInput;
  readonly selection: ItemStoreSelection;
}): PrepareReopenOutcome {
  const { input, selection } = params;
  const existing = readExistingReopenRequest({
    selection,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
  });
  if (!existing.ok) return existing;
  if (existing.request === null) {
    return {
      ok: false,
      failure: {
        kind: "precondition",
        message: `No reopen request exists for record ${input.recordId} chapter ${input.chapterKey}. Repair: check --record and --reference and run chapter reopen again.`,
      },
    };
  }
  const checkClosed = () =>
    confirmReopenReadBack(
      selection,
      input,
      (request) => request.state === "closed",
    );
  if (existing.request.state === "closed") {
    return unchangedReopenPlan({
      readBack: checkClosed,
      reply: () => ({
        message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): unchanged (already closed).`,
        data: {
          status: "unchanged",
          record: input.recordId,
          chapterKey: input.chapterKey,
          requestState: "closed",
        },
      }),
    });
  }

  let writeFailed = false;
  let storeRefusal: StoreRefusalAnswer | null = null;
  let status: "dismissed" | "unchanged" = "dismissed";
  return {
    ok: true,
    plan: {
      execute: (operationId) => {
        const closed = closeReopenRequest({
          selection,
          recordId: input.recordId,
          chapterKey: input.chapterKey,
          nowIso: input.nowIso,
          operationId,
        });
        if (closed.kind === "refused") {
          storeRefusal = captureStoreRefusal(closed);
          writeFailed = true;
          return Promise.resolve();
        }
        if (closed.value.kind === "refused") {
          writeFailed = true;
          return Promise.resolve();
        }
        status = closed.value.kind;
        return Promise.resolve();
      },
      readBack: () => (writeFailed ? Promise.resolve(false) : checkClosed()),
      reply: () =>
        status === "unchanged"
          ? {
              message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): unchanged (already closed).`,
              data: {
                status: "unchanged",
                record: input.recordId,
                chapterKey: input.chapterKey,
                requestState: "closed",
              },
            }
          : {
              message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): dismissed.`,
              data: {
                status: "dismissed",
                record: input.recordId,
                chapterKey: input.chapterKey,
              },
            },
      failedAfterStart: () => writeFailed,
      storeRefusal: () => storeRefusal,
    },
  };
}
