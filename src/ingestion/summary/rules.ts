import { initialStoreEpoch } from "../batch/retractions/rules.ts";
import { batchContract } from "../batch/rules.ts";
import type { StoreEpoch } from "../batch/rules.ts";

type StoreSummaryRecordCount = {
  readonly record: string;
  readonly itemCount: number;
};

type StoreSummaryCoverageGap = {
  readonly from: string;
  readonly through: string;
};

type StoreSummaryCoverage = {
  readonly source: string;
  readonly record: string;
  readonly coveredTo: string;
  readonly coverageGaps: readonly StoreSummaryCoverageGap[];
};

export type StoreSummaryLatestPush =
  | {
      readonly kind: "recorded";
      readonly arrivedAt: string | null;
      readonly added: number;
      readonly revised: number;
      readonly unchanged: number;
    }
  | {
      readonly kind: "cleared";
      readonly arrivedAt: string | null;
    };

export type StoreSummaryPartiesBySource = {
  readonly source: string;
  readonly partyKeys: number;
  readonly unlinkedPartyKeys: number;
  readonly unlinkedItems: number;
};

export type StoreSummaryData = {
  readonly storeId: string;
  readonly storeExists: boolean;
  readonly formatVersion: number | null;
  readonly storeEpoch: StoreEpoch;
  readonly accepts: typeof batchContract;
  readonly counts: {
    readonly items: number;
    readonly itemRevisions: number;
    readonly retractions: number;
    readonly pushReceipts: number;
  };
  readonly nonOwnWordsTextRows: number;
  readonly readThrough: number;
  readonly latestPush: StoreSummaryLatestPush | null;
  readonly waiting: readonly StoreSummaryRecordCount[];
  readonly orphaned: readonly StoreSummaryRecordCount[];
  readonly coverage: readonly StoreSummaryCoverage[];
  readonly parties: readonly StoreSummaryPartiesBySource[];
};

export function emptyStoreSummaryData(
  storeId: string,
  storeEpoch: StoreEpoch = initialStoreEpoch,
): StoreSummaryData {
  return {
    storeId,
    storeExists: false,
    formatVersion: null,
    storeEpoch,
    accepts: batchContract,
    counts: { items: 0, itemRevisions: 0, retractions: 0, pushReceipts: 0 },
    nonOwnWordsTextRows: 0,
    readThrough: 0,
    latestPush: null,
    waiting: [],
    orphaned: [],
    coverage: [],
    parties: [],
  };
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

export function storeSummaryLine(data: StoreSummaryData): string {
  if (!data.storeExists) {
    return `No item store exists yet for store ${data.storeId}.`;
  }
  return `Item store ${data.storeId}: ${plural(data.counts.items, "item", "items")}, ${plural(data.counts.itemRevisions, "item revision", "item revisions")}, ${plural(data.counts.pushReceipts, "push receipt", "push receipts")}.`;
}

export function fieldsOf(value: unknown): ReadonlyMap<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : null;
}

export function textField(
  fields: ReadonlyMap<string, unknown>,
  key: string,
): string | null {
  const candidate = fields.get(key);
  return typeof candidate === "string" ? candidate : null;
}

export function numberField(
  fields: ReadonlyMap<string, unknown>,
  key: string,
): number | null {
  const candidate = fields.get(key);
  return typeof candidate === "number" && Number.isFinite(candidate)
    ? candidate
    : null;
}

function formatUtcPlainInstant(instant: string): string {
  const parsed = Date.parse(instant);
  if (Number.isFinite(parsed)) {
    const iso = new Date(parsed).toISOString().replace(/\.000Z$/, "Z");
    return `${iso.slice(0, -1)} UTC`;
  }
  const stripped = instant.endsWith("Z") ? instant.slice(0, -1) : instant;
  return `${stripped} UTC`;
}

function formatLatestPushLine(value: unknown): string {
  const latest = fieldsOf(value);
  if (latest === null) return "Latest push: none";
  const arrivedAt = textField(latest, "arrivedAt");
  const instantLabel =
    arrivedAt === null ? "not recorded" : formatUtcPlainInstant(arrivedAt);
  if (textField(latest, "kind") === "cleared") {
    return `Latest push: ${instantLabel} (counts cleared by erasure)`;
  }
  const added = numberField(latest, "added");
  const revised = numberField(latest, "revised");
  const unchanged = numberField(latest, "unchanged");
  if (added === null || revised === null || unchanged === null) {
    return "Latest push: none";
  }
  return `Latest push: ${instantLabel} (${String(added)} added, ${String(revised)} revised, ${String(unchanged)} unchanged)`;
}

function formatRecordCountSection(
  label: string,
  value: unknown,
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) {
    return [`${label}: none`];
  }
  const lines: string[] = [];
  for (const raw of value) {
    const entry = fieldsOf(raw);
    if (entry === null) continue;
    const record = textField(entry, "record");
    const itemCount = numberField(entry, "itemCount");
    if (record === null || itemCount === null) continue;
    lines.push(`  ${record}: ${plural(itemCount, "item", "items")}`);
  }
  return lines.length === 0
    ? [`${label}: none`]
    : [`${label}: ${String(lines.length)}`, ...lines];
}

function formatCoverageGaps(value: unknown): string {
  if (!Array.isArray(value) || value.length === 0) return "no coverage gaps";
  const formatted: string[] = [];
  for (const raw of value) {
    const gap = fieldsOf(raw);
    if (gap === null) continue;
    const from = textField(gap, "from");
    const through = textField(gap, "through");
    if (from === null || through === null) continue;
    formatted.push(
      `${formatUtcPlainInstant(from)} to ${formatUtcPlainInstant(through)}`,
    );
  }
  return formatted.length === 0
    ? "no coverage gaps"
    : `coverage gaps: ${formatted.join(", ")}`;
}

function formatCoverageSection(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) {
    return ["Coverage: none"];
  }
  const lines: string[] = [];
  for (const raw of value) {
    const entry = fieldsOf(raw);
    if (entry === null) continue;
    const source = textField(entry, "source");
    const record = textField(entry, "record");
    const coveredTo = textField(entry, "coveredTo");
    if (source === null || record === null || coveredTo === null) continue;
    const gaps = formatCoverageGaps(entry.get("coverageGaps"));
    lines.push(
      `  ${source} / ${record}: covered to ${formatUtcPlainInstant(coveredTo)} (${gaps})`,
    );
  }
  return lines.length === 0 ? ["Coverage: none"] : ["Coverage:", ...lines];
}

function formatPartiesSection(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) {
    return ["Parties: none"];
  }
  const lines: string[] = [];
  for (const raw of value) {
    const entry = fieldsOf(raw);
    if (entry === null) continue;
    const source = textField(entry, "source");
    const partyKeys = numberField(entry, "partyKeys");
    const unlinkedPartyKeys = numberField(entry, "unlinkedPartyKeys");
    const unlinkedItems = numberField(entry, "unlinkedItems");
    if (
      source === null ||
      partyKeys === null ||
      unlinkedPartyKeys === null ||
      unlinkedItems === null
    ) {
      continue;
    }
    lines.push(
      `  ${source}: ${plural(partyKeys, "party key", "party keys")} (${plural(unlinkedPartyKeys, "unlinked party key", "unlinked party keys")}, ${plural(unlinkedItems, "unlinked item", "unlinked items")})`,
    );
  }
  return lines.length === 0 ? ["Parties: none"] : ["Parties:", ...lines];
}

function formatContractLine(value: unknown): string {
  const accepts = fieldsOf(value);
  if (accepts === null) return "Accepted contract: unknown";
  const version = numberField(accepts, "version");
  const addition = numberField(accepts, "addition");
  if (version === null || addition === null) {
    return "Accepted contract: unknown";
  }
  return `Accepted contract: version ${String(version)}, addition ${String(addition)}`;
}

function formatCountsLine(value: unknown): string {
  const counts = fieldsOf(value);
  if (counts === null)
    return "Counts: 0 items, 0 item revisions, 0 retractions, 0 push receipts";
  const items = numberField(counts, "items") ?? 0;
  const itemRevisions = numberField(counts, "itemRevisions") ?? 0;
  const retractions = numberField(counts, "retractions") ?? 0;
  const pushReceipts = numberField(counts, "pushReceipts") ?? 0;
  return `Counts: ${plural(items, "item", "items")}, ${plural(itemRevisions, "item revision", "item revisions")}, ${plural(retractions, "retraction", "retractions")}, ${plural(pushReceipts, "push receipt", "push receipts")}`;
}

export function storeSummaryPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = fieldsOf(envelope.result.data);
  if (data === null) return [];
  const storeId = textField(data, "storeId");
  if (storeId === null) return [];
  const storeExists = data.get("storeExists") === true;
  const formatVersion = numberField(data, "formatVersion");
  const storeEpoch = numberField(data, "storeEpoch") ?? 0;
  const nonOwnWordsTextRows = numberField(data, "nonOwnWordsTextRows") ?? 0;
  const readThrough = numberField(data, "readThrough") ?? 0;
  const lines: string[] = [`Store ID: ${storeId}`];
  if (!storeExists) {
    lines.push("Store: none (no store exists yet)");
  }
  lines.push(
    `Format version: ${formatVersion === null ? "none" : String(formatVersion)}`,
    `Store epoch: ${String(storeEpoch)}`,
    formatContractLine(data.get("accepts")),
    formatCountsLine(data.get("counts")),
    `Non-own-words text rows: ${String(nonOwnWordsTextRows)}`,
    `Read-through: ${String(readThrough)}`,
    formatLatestPushLine(data.get("latestPush")),
    ...formatRecordCountSection("Waiting records", data.get("waiting")),
    ...formatRecordCountSection("Orphaned records", data.get("orphaned")),
    ...formatCoverageSection(data.get("coverage")),
    ...formatPartiesSection(data.get("parties")),
  );
  return lines;
}
