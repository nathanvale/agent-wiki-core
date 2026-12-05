import { basename, dirname, resolve } from "node:path";
import type { NoteSurface, SurfaceFault } from "../note-surface/rules.ts";
import { readBoundedUtf8File } from "../shared/bounded-file.ts";
import { readingStore } from "../shared/item-store/database.ts";
import type { StoreRefusalReason } from "../shared/item-store/database.ts";
import { selectItemStore } from "../shared/item-store/identity.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";
import { wikiStateFolders } from "../shared/state-folders.ts";
import { checkBatch } from "./batch/rules.ts";
import type { BatchV1 } from "./batch/rules.ts";
import type { IngestionOption } from "./option.ts";

const batchLimitBytes = 4 * 1024 * 1024;

export type PushFinding = {
  readonly position: string;
  readonly kind: string;
  readonly id?: string;
};

type PreparedPush =
  | {
      readonly kind: "ready";
      readonly batch: BatchV1;
      readonly selection: ItemStoreSelection;
    }
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly reason?: StoreRefusalReason;
      readonly stateFolderUnresolved?: true;
    }
  | {
      readonly kind: "batch-refused";
      readonly findings: readonly PushFinding[];
    };

type Step<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: PreparedPush };

function refusal(message: string): { ok: false; refusal: PreparedPush } {
  return { ok: false, refusal: { kind: "refused", message } };
}

function readBatchFile(batchPath: string): Step<unknown> {
  const absolute = resolve(batchPath);
  const repair = `Repair: pass --batch one regular UTF-8 JSON file of at most ${String(batchLimitBytes)} bytes.`;
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    batchLimitBytes,
  );
  if (!read.ok)
    return refusal(`The batch file cannot be read (${read.reason}). ${repair}`);
  try {
    const parsed: unknown = JSON.parse(read.text);
    return { ok: true, value: parsed };
  } catch {
    return refusal(`The batch file is not valid JSON. ${repair}`);
  }
}

function surfaceRefusal(fault: SurfaceFault): {
  ok: false;
  refusal: PreparedPush;
} {
  return refusal(surfaceRefusalMessage(fault));
}

async function resolveRecords(
  batch: BatchV1,
  surface: NoteSurface,
): Promise<Step<null>> {
  const listed = await filedRecords(surface);
  if (!listed.ok) {
    return surfaceRefusal(listed.fault);
  }
  const findings: PushFinding[] = [];
  for (const [index, record] of batch.records.entries()) {
    const resolution = resolveFiledRecord(listed.filed, record);
    if (resolution.kind === "one") continue;
    if (resolution.kind === "refused") {
      return surfaceRefusal(resolution.fault);
    }
    findings.push({
      position: `records.${String(index)}`,
      kind: resolution.kind === "none" ? "record-not-filed" : "record-shared",
    });
  }
  return findings.length === 0
    ? { ok: true, value: null }
    : { ok: false, refusal: { kind: "batch-refused", findings } };
}

function selectStore(
  wikiRoot: string,
  itemStoreFolder: string,
): Step<ItemStoreSelection> {
  const selected = selectItemStore(wikiRoot, itemStoreFolder);
  if (!selected.ok) return refusal(selected.message);
  const verified = readingStore(selected.selection, () => null);
  return verified.kind === "refused"
    ? {
        ok: false,
        refusal: {
          kind: "refused",
          message: verified.message,
          reason: verified.reason,
        },
      }
    : { ok: true, value: selected.selection };
}

type PrepareRequest = {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly batchPath: string;
  readonly ingestion: IngestionOption;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly surface: NoteSurface;
};

export async function preparePush(
  request: PrepareRequest,
): Promise<PreparedPush> {
  const folders = wikiStateFolders(
    request.cli,
    request.environment,
    request.wikiRoot,
  );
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
  const resolved = await resolveRecords(checked.value, request.surface);
  if (!resolved.ok) return resolved.refusal;
  const store = selectStore(request.wikiRoot, folders.itemStore);
  if (!store.ok) return store.refusal;
  return { kind: "ready", batch: checked.value, selection: store.value };
}
