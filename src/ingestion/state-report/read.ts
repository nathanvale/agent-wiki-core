import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import { inspectItemStoreErasure } from "../../shared/item-store/erasure-inspect.ts";
import type { ItemStoreErasureRead } from "../../shared/item-store/erasure-inspect.ts";
import { storeFolderRepair } from "../../shared/item-store/refusals.ts";
import { wikiStateFolders } from "../../shared/state-folders.ts";
import type { SuiteFolder } from "../../shared/state-folders.ts";
import { textOrder } from "../../shared/text/rules.ts";
import type { IngestionOption } from "../option.ts";
import { stateReportRefusalMessage } from "../plain.ts";
import { stateCommandKind } from "./rules.ts";
import type { StateReportRead } from "./rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

type StateReadEntries = Extract<StateReportRead, { readonly kind: "read" }>;

const reflectionCaptureFactsSchema = z.strictObject({
  wikiRoot: z.string().min(1),
});

type UnfinishedResource = {
  readonly kind: string;
  readonly path: string;
};

type UnfinishedScopeSummary = {
  readonly store: string | null;
  readonly storePath?: string;
  readonly storeId?: string;
  readonly resource?: UnfinishedResource;
};

type HistoryResource = {
  readonly resource: string;
  readonly path?: string;
  readonly key?: string;
};

function targetOf(entry: HistoryResource | undefined): string | undefined {
  return entry?.path ?? entry?.key;
}

function storeIdFromPath(storePath: string): string {
  const file = basename(storePath);
  return file.endsWith(".sqlite") ? file.slice(0, -".sqlite".length) : file;
}

function canonicalStorePath(storePath: string): string {
  const folder = dirname(storePath);
  try {
    return join(realpathSync(folder), basename(storePath));
  } catch (error) {
    void error;
    return join(resolve(folder), basename(storePath));
  }
}

function namedResourceSummary(
  resources: readonly HistoryResource[],
  kind: "wiki" | "note",
): UnfinishedScopeSummary {
  const target = targetOf(resources.find((entry) => entry.resource === kind));
  return target === undefined
    ? { store: null }
    : { store: null, resource: { kind, path: target } };
}

function otherScopeSummary(
  resources: readonly HistoryResource[],
): UnfinishedScopeSummary {
  const itemStore = resources.find((entry) => entry.resource === "item-store");
  if (itemStore !== undefined) {
    return { store: targetOf(itemStore) ?? null };
  }
  const other = resources.find((entry) => targetOf(entry) !== undefined);
  const target = targetOf(other);
  return other === undefined || target === undefined
    ? { store: null }
    : { store: null, resource: { kind: other.resource, path: target } };
}

async function scopeSummaryOf(
  ingestion: Pick<IngestionOption, "state">,
  operationId: string,
  commandIdentity: string,
): Promise<UnfinishedScopeSummary> {
  const result = await ingestion.state.history(operationId);
  if (!result.ok) return { store: null };
  const resources = result.history.scope.resources;
  const kind = stateCommandKind(commandIdentity);
  switch (kind) {
    case "push": {
      const storePath = resources.find(
        (entry) => entry.resource === "item-store" && entry.path !== undefined,
      )?.path;
      const storeKey = resources.find(
        (entry) => entry.resource === "item-store" && entry.key !== undefined,
      )?.key;
      const store = storePath ?? storeKey ?? null;
      return store === null
        ? { store: null }
        : {
            store,
            ...(storePath === undefined ? {} : { storePath }),
            storeId: storeKey ?? storeIdFromPath(store),
          };
    }
    case "reflection-add": {
      const parsedFacts = reflectionCaptureFactsSchema.safeParse(
        result.history.facts,
      );
      return parsedFacts.success
        ? {
            store: null,
            resource: {
              kind: "reflection-capture",
              path: parsedFacts.data.wikiRoot,
            },
          }
        : { store: null };
    }
    case "chapter-apply":
    case "chapter-reopen":
    case "weekly-log-apply":
    case "brief-refresh":
      return namedResourceSummary(resources, "wiki");
    case "note":
    case "note-edit":
      return namedResourceSummary(resources, "note");
    case "other":
      return otherScopeSummary(resources);
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

function erasureForPushCase(
  inspection: ItemStoreErasureRead,
  operationId: string,
): StateReadEntries["unfinished"][number]["erasure"] {
  if (inspection.kind === "pending-erasure") {
    return {
      requestId: inspection.requestId,
      phase: inspection.phase,
      nextStep: `ingestion-batch push --resume-erase ${inspection.requestId}`,
    };
  }
  if (inspection.kind === "clean") {
    const completed = inspection.completedErasures.find((run) =>
      run.operationIds.includes(operationId),
    );
    if (completed !== undefined) {
      return {
        requestId: completed.requestId,
        phase: "completed",
        nextStep: `ingestion-batch push --resume-erase ${completed.requestId}`,
      };
    }
  }
  return undefined;
}

const sqliteExtension = ".sqlite";

type StoreFolderFile = {
  readonly storeId: string;
  readonly storePath: string;
};

type StoreFolderScanOutcome =
  | { readonly kind: "missing" }
  | { readonly kind: "ok"; readonly files: readonly StoreFolderFile[] }
  | {
      readonly kind: "unreadable";
      readonly message: string;
      readonly repair: string;
    };

function errorCodeLabel(error: unknown): string {
  const code: unknown = Reflect.get(Object(error), "code");
  return typeof code === "string" && code.length > 0 ? code : "unreadable";
}

function listSqliteStoreFiles(itemStoreFolder: string): StoreFolderScanOutcome {
  try {
    const linkStat = lstatSync(itemStoreFolder, { throwIfNoEntry: false });
    if (linkStat === undefined) return { kind: "missing" };
    const folderStat = statSync(itemStoreFolder, { throwIfNoEntry: false });
    if (folderStat === undefined) {
      return {
        kind: "unreadable",
        message: refusalLine({
          problem: "The item store folder is a broken symlink.",
          repair: `${storeFolderRepair}`,
        }),
        repair: storeFolderRepair,
      };
    }
    if (!folderStat.isDirectory()) {
      return {
        kind: "unreadable",
        message: refusalLine({
          problem: "The item store folder path is not a directory.",
          repair: `${storeFolderRepair}`,
        }),
        repair: storeFolderRepair,
      };
    }
    const resolvedFolder = realpathSync(itemStoreFolder);
    const files = readdirSync(resolvedFolder, { withFileTypes: true })
      .map((entry) => entry.name)
      .filter(
        (name) =>
          name.endsWith(sqliteExtension) &&
          name.length > sqliteExtension.length,
      )
      .toSorted()
      .map((name) => ({
        storeId: name.slice(0, -sqliteExtension.length),
        storePath: join(resolvedFolder, name),
      }));
    return { kind: "ok", files };
  } catch (error) {
    return {
      kind: "unreadable",
      message: refusalLine({
        problem: `The item store folder cannot be read (${errorCodeLabel(error)}).`,
        repair: `${storeFolderRepair}`,
      }),
      repair: storeFolderRepair,
    };
  }
}

function collectStoreFindings(
  scannedFiles: readonly StoreFolderFile[],
  inspected: ReadonlyMap<
    string,
    {
      readonly storeId: string;
      readonly inspection: ItemStoreErasureRead;
    }
  >,
): {
  readonly pendingErasures: StateReadEntries["pendingErasures"];
  readonly storeConditions: StateReadEntries["storeConditions"];
} {
  const all = new Map(inspected);
  for (const file of scannedFiles) {
    const key = canonicalStorePath(file.storePath);
    if (all.has(key)) continue;
    all.set(key, {
      storeId: file.storeId,
      inspection: inspectItemStoreErasure(key, file.storeId),
    });
  }
  const pendingErasures: StateReadEntries["pendingErasures"][number][] = [];
  const storeConditions: StateReadEntries["storeConditions"][number][] = [];
  const sortedEntries = [...all.entries()].toSorted(([left], [right]) =>
    textOrder(left, right),
  );
  for (const [storePath, entry] of sortedEntries) {
    const { inspection } = entry;
    if (inspection.kind === "pending-erasure") {
      pendingErasures.push({
        storeId: inspection.storeId,
        store: storePath,
        requestId: inspection.requestId,
        phase: inspection.phase,
        nextStep: `ingestion-batch push --resume-erase ${inspection.requestId}`,
      });
    } else if (inspection.kind === "problem") {
      storeConditions.push({
        storeId: inspection.storeId,
        store: storePath,
        condition: inspection.condition,
        message: inspection.message,
        repair: inspection.repair,
      });
    }
  }
  return { pendingErasures, storeConditions };
}

export async function readStateReport(input: {
  readonly ingestion: Pick<IngestionOption, "state">;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly cli: string;
  readonly suite?: SuiteFolder;
}): Promise<StateReportRead> {
  const { ingestion, environment, cli, suite } = input;
  const folders = wikiStateFolders(
    cli,
    environment,
    suite === undefined ? undefined : { suite },
  );
  if (!folders.resolved)
    return {
      kind: "refused",
      message: folders.message,
    };
  const report = ingestion.state.report();
  if (!report.ok && report.reason !== "missing")
    return {
      kind: "refused",
      message: stateReportRefusalMessage(report.reason),
    };
  const folderScan = listSqliteStoreFiles(folders.itemStore);
  if (folderScan.kind === "unreadable")
    return {
      kind: "refused",
      message: folderScan.message,
    };
  const inspected = new Map<
    string,
    {
      readonly storeId: string;
      readonly inspection: ItemStoreErasureRead;
    }
  >();
  const inspectStoreOnce = (
    storePath: string,
    storeId: string,
  ): ItemStoreErasureRead => {
    const key = canonicalStorePath(storePath);
    const cached = inspected.get(key);
    if (cached !== undefined) return cached.inspection;
    const inspection = inspectItemStoreErasure(key, storeId);
    inspected.set(key, { storeId, inspection });
    return inspection;
  };
  const unfinished = report.ok
    ? await Promise.all(
        report.unfinished.map(async (entry) => {
          const scope = await scopeSummaryOf(
            ingestion,
            entry.operationId,
            entry.commandIdentity,
          );
          const kind = stateCommandKind(entry.commandIdentity);
          const erasure =
            kind === "push" && scope.storePath !== undefined
              ? erasureForPushCase(
                  inspectStoreOnce(
                    scope.storePath,
                    scope.storeId ?? storeIdFromPath(scope.storePath),
                  ),
                  entry.operationId,
                )
              : undefined;
          return {
            operationId: entry.operationId,
            commandIdentity: entry.commandIdentity,
            effects: [...entry.effects],
            store: scope.store,
            ...(scope.resource === undefined
              ? {}
              : { resource: scope.resource }),
            ...(erasure === undefined ? {} : { erasure }),
          };
        }),
      )
    : [];
  const { pendingErasures, storeConditions } = collectStoreFindings(
    folderScan.kind === "ok" ? folderScan.files : [],
    inspected,
  );
  return { kind: "read", unfinished, pendingErasures, storeConditions };
}
