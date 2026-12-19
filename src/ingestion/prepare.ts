import { basename, dirname, resolve } from "node:path";
import type { NoteSurface, SurfaceFault } from "../note-surface/rules.ts";
import { readBoundedUtf8File } from "../shared/bounded-file.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import {
  readingStore,
  storeFormatVersionOf,
} from "../shared/item-store/database.ts";
import type { StoreRefusalReason } from "../shared/item-store/rules.ts";
import { selectItemStore } from "../shared/item-store/identity.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import { readStoreEpoch } from "../shared/item-store/retractions.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";
import { wikiStateFolders } from "../shared/state-folders.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import { ownerRequiredRepair } from "../shared/unattended/rules.ts";
import { stringOption } from "../shared/wiki-command.ts";
import {
  batchStoreEpoch,
  initialStoreEpoch,
} from "./batch/retractions/rules.ts";
import { checkBatch } from "./batch/rules.ts";
import type { BatchV1, StoreEpoch } from "./batch/rules.ts";
import type { ErasureRequestId } from "./erasure/rules.ts";
import type { IngestionOption } from "./option.ts";
import { ownWordsBatchNeedsOwner } from "./push-mode/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const batchLimitBytes = 4 * 1024 * 1024;

export const batchOption = stringOption(
  "--batch",
  "Path to one version 1 ingestion batch file, at most 4 MiB of UTF-8 JSON.",
  true,
);

export type PushFinding = {
  readonly position: string;
  readonly kind: string;
  readonly id?: string;
};

type PreparedBatchReady = {
  readonly kind: "ready";
  readonly batch: BatchV1;
  readonly selection: ItemStoreSelection;
  readonly storeEpoch: StoreEpoch;
  readonly waitingRecords: ReadonlySet<string>;
  readonly nowFiled: readonly string[];
};

export type PreparedBatchPush = PreparedBatchReady & {
  readonly arrivedAt: string;
};

type PreparedBatchRefusal =
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly reason?: StoreRefusalReason;
      readonly pendingRequestId?: ErasureRequestId;
      readonly stateFolderUnresolved?: true;
    }
  | {
      readonly kind: "epoch-stale";
      readonly storeEpoch: StoreEpoch;
    }
  | {
      readonly kind: "batch-refused";
      readonly findings: readonly PushFinding[];
    }
  | { readonly kind: "owner-required"; readonly message: string };

type PreparedBatch = PreparedBatchReady | PreparedBatchRefusal;

type PreparedPush = PreparedBatchPush | PreparedBatchRefusal;

type Step<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: PreparedBatchRefusal };

function refusal(message: string): {
  ok: false;
  refusal: PreparedBatchRefusal;
} {
  return { ok: false, refusal: { kind: "refused", message } };
}

function readBatchFile(batchPath: string): Step<unknown> {
  const absolute = resolve(batchPath);
  const repair = `pass --batch one regular UTF-8 JSON file of at most ${String(batchLimitBytes)} bytes.`;
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    batchLimitBytes,
  );
  if (!read.ok)
    return refusal(
      refusalLine({
        problem: `The batch file cannot be read (${read.reason}).`,
        repair,
      }),
    );
  try {
    const parsed: unknown = JSON.parse(read.text);
    return { ok: true, value: parsed };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return refusal(
        refusalLine({
          problem: "The batch file is not valid JSON.",
          repair,
        }),
      );
    }
    throw error;
  }
}

function surfaceRefusal(fault: SurfaceFault): {
  ok: false;
  refusal: PreparedBatchRefusal;
} {
  return refusal(surfaceRefusalMessage(fault));
}

type ResolvedBatchRecords = {
  readonly waitingRecords: ReadonlySet<string>;
  readonly nowFiled: readonly string[];
};

type SingleRecordResolution =
  | { readonly kind: "filed"; readonly nowFiled: boolean }
  | { readonly kind: "waiting" }
  | { readonly kind: "finding"; readonly finding: PushFinding }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

function classifyRecordResolution(
  resolution: ReturnType<typeof resolveFiledRecord>,
  index: number,
  annotated: boolean,
): SingleRecordResolution {
  switch (resolution.kind) {
    case "one":
      return { kind: "filed", nowFiled: annotated };
    case "refused":
      return { kind: "refused", fault: resolution.fault };
    case "none":
      return annotated
        ? { kind: "waiting" }
        : {
            kind: "finding",
            finding: {
              position: `records.${String(index)}`,
              kind: "record-not-filed",
            },
          };
    case "shared":
      return {
        kind: "finding",
        finding: {
          position: `records.${String(index)}`,
          kind: "record-shared",
        },
      };
    default: {
      const unhandled: never = resolution;
      return unhandled;
    }
  }
}

async function resolveRecords(
  batch: BatchV1,
  surface: NoteSurface,
): Promise<Step<ResolvedBatchRecords>> {
  const listed = await filedRecords(surface);
  if (!listed.ok) return surfaceRefusal(listed.fault);
  const annotated = new Set((batch.unfiled ?? []).map((entry) => entry.record));
  const waitingRecords = new Set<string>();
  const nowFiled: string[] = [];
  const findings: PushFinding[] = [];
  for (const [index, record] of batch.records.entries()) {
    const outcome = classifyRecordResolution(
      resolveFiledRecord(listed.filed, record),
      index,
      annotated.has(record),
    );
    if (outcome.kind === "refused") return surfaceRefusal(outcome.fault);
    if (outcome.kind === "filed" && outcome.nowFiled) nowFiled.push(record);
    else if (outcome.kind === "waiting") waitingRecords.add(record);
    else if (outcome.kind === "finding") findings.push(outcome.finding);
  }
  return findings.length === 0
    ? { ok: true, value: { waitingRecords, nowFiled } }
    : { ok: false, refusal: { kind: "batch-refused", findings } };
}

function selectStore(
  wikiRoot: string,
  itemStoreFolder: string,
  verifyStore: boolean,
): Step<{
  readonly selection: ItemStoreSelection;
  readonly storeEpoch: StoreEpoch;
}> {
  const selected = selectItemStore(wikiRoot, itemStoreFolder);
  if (!selected.ok) return refusal(selected.message);
  if (!verifyStore) {
    return {
      ok: true,
      value: { selection: selected.selection, storeEpoch: initialStoreEpoch },
    };
  }
  const verified = readingStore(selected.selection, (database) =>
    readStoreEpoch(database, storeFormatVersionOf(database)),
  );
  switch (verified.kind) {
    case "ok":
      return {
        ok: true,
        value: { selection: selected.selection, storeEpoch: verified.value },
      };
    case "missing":
      return {
        ok: true,
        value: {
          selection: selected.selection,
          storeEpoch: verified.storeEpoch ?? initialStoreEpoch,
        },
      };
    case "refused":
      return {
        ok: false,
        refusal: {
          kind: "refused",
          message: verified.message,
          reason: verified.reason,
          ...(verified.pendingRequestId === undefined
            ? {}
            : { pendingRequestId: verified.pendingRequestId }),
        },
      };
    default: {
      const unhandled: never = verified;
      return unhandled;
    }
  }
}

type PrepareBatchRequest = {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly batchPath: string;
  readonly ingestion: IngestionOption;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly surface: NoteSurface;
  readonly verifyStore?: boolean;
  readonly refusedSource: string | null;
};

type PrepareRequest = PrepareBatchRequest & {
  readonly calendar: WikiCalendar;
};

export async function prepareBatch(
  request: PrepareBatchRequest,
): Promise<PreparedBatch> {
  const folders = wikiStateFolders(request.cli, request.environment, {
    wikiRoot: request.wikiRoot,
    ...(request.suite === undefined ? {} : { suite: request.suite }),
  });
  if (!folders.resolved)
    return {
      kind: "refused",
      message: folders.message,
      stateFolderUnresolved: true,
    };
  const raw = readBatchFile(request.batchPath);
  if (!raw.ok) return raw.refusal;
  const checked = checkBatch(raw.value, request.ingestion);
  if (!checked.ok) return { kind: "batch-refused", findings: checked.findings };
  if (
    request.refusedSource !== null &&
    ownWordsBatchNeedsOwner({
      batchSource: checked.value.source,
      ownWordsSource: request.refusedSource,
    })
  ) {
    return {
      kind: "owner-required",
      message: refusalLine({
        problem: `The batch comes from "${checked.value.source}", the declared own-words source, so it stores the owner's own words.`,
        repair: `${ownerRequiredRepair}`,
      }),
    };
  }
  const resolved = await resolveRecords(checked.value, request.surface);
  if (!resolved.ok) return resolved.refusal;
  const store = selectStore(
    request.wikiRoot,
    folders.itemStore,
    request.verifyStore ?? true,
  );
  if (!store.ok) return store.refusal;
  return {
    kind: "ready",
    batch: checked.value,
    selection: store.value.selection,
    storeEpoch: store.value.storeEpoch,
    waitingRecords: resolved.value.waitingRecords,
    nowFiled: resolved.value.nowFiled,
  };
}

export async function preparePush(
  request: PrepareRequest,
): Promise<PreparedPush> {
  const prepared = await prepareBatch(request);
  if (prepared.kind !== "ready") return prepared;
  if (batchStoreEpoch(prepared.batch) !== prepared.storeEpoch) {
    return { kind: "epoch-stale", storeEpoch: prepared.storeEpoch };
  }
  const clockOutcome = request.calendar.read();
  if (!clockOutcome.ok)
    return { kind: "refused", message: clockOutcome.message };
  return {
    ...prepared,
    arrivedAt: clockOutcome.instant.toISOString(),
  };
}
