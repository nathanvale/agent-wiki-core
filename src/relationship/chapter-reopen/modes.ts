import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import {
  closeReopenRequest,
  openReopenRequest,
  readOpenReopenRequestForRecord,
  readReopenRequest,
} from "../../shared/item-store/reopen-requests.ts";
import type { ReopenReason } from "../../shared/item-store/reopen-requests/rules.ts";
import {
  type ChapterReopenCommandOptions,
  type ParsedReopenInput,
  type PrepareReopenOutcome,
  mapStoreRefusal,
  readSectionAndChapter,
} from "./prepare.ts";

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
  const existing = readReopenRequest({
    selection,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
  });
  if (existing.kind === "refused") {
    return { ok: false, failure: mapStoreRefusal(existing) };
  }
  const existingRequest = existing.kind === "ok" ? existing.value : null;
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
    return {
      ok: true,
      plan: {
        execute: () => Promise.resolve(),
        readBack: () => {
          const check = readReopenRequest({
            selection,
            recordId: input.recordId,
            chapterKey: input.chapterKey,
          });
          return Promise.resolve(
            check.kind === "ok" &&
              check.value !== null &&
              check.value.state === "open" &&
              check.value.reason === reason &&
              check.value.targetSeal === loaded.entry.seal,
          );
        },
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
        failedAfterStart: () => false,
      },
    };
  }

  let writeFailed = false;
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
        if (written.kind !== "ok" || written.value.kind === "refused") {
          writeFailed = true;
          return Promise.resolve();
        }
        outcomeStatus = written.value.kind;
        resultProposedLines = written.value.request.proposedLines;
        return Promise.resolve();
      },
      readBack: () => {
        if (writeFailed) return Promise.resolve(false);
        const check = readReopenRequest({
          selection,
          recordId: input.recordId,
          chapterKey: input.chapterKey,
        });
        return Promise.resolve(
          check.kind === "ok" &&
            check.value !== null &&
            check.value.state === "open" &&
            check.value.reason === reason &&
            check.value.targetSeal === loaded.entry.seal,
        );
      },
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
    },
  };
}

export function prepareCloseReopen(params: {
  readonly input: ParsedReopenInput;
  readonly selection: ItemStoreSelection;
}): PrepareReopenOutcome {
  const { input, selection } = params;
  const existing = readReopenRequest({
    selection,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
  });
  if (existing.kind === "refused") {
    return { ok: false, failure: mapStoreRefusal(existing) };
  }
  if (existing.kind === "missing" || existing.value === null) {
    return {
      ok: false,
      failure: {
        kind: "precondition",
        message: `No reopen request exists for record ${input.recordId} chapter ${input.chapterKey}. Repair: check --record and --reference and run chapter reopen again.`,
      },
    };
  }
  if (existing.value.state === "closed") {
    return {
      ok: true,
      plan: {
        execute: () => Promise.resolve(),
        readBack: () => {
          const check = readReopenRequest({
            selection,
            recordId: input.recordId,
            chapterKey: input.chapterKey,
          });
          return Promise.resolve(
            check.kind === "ok" &&
              check.value !== null &&
              check.value.state === "closed",
          );
        },
        reply: () => ({
          message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): unchanged (already closed).`,
          data: {
            status: "unchanged",
            record: input.recordId,
            chapterKey: input.chapterKey,
            requestState: "closed",
          },
        }),
        failedAfterStart: () => false,
      },
    };
  }

  let writeFailed = false;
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
        if (closed.kind !== "ok" || closed.value.kind === "refused") {
          writeFailed = true;
          return Promise.resolve();
        }
        status = closed.value.kind;
        return Promise.resolve();
      },
      readBack: () => {
        if (writeFailed) return Promise.resolve(false);
        const check = readReopenRequest({
          selection,
          recordId: input.recordId,
          chapterKey: input.chapterKey,
        });
        return Promise.resolve(
          check.kind === "ok" &&
            check.value !== null &&
            check.value.state === "closed",
        );
      },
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
    },
  };
}
