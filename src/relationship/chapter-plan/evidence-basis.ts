import { createHash } from "node:crypto";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { PeopleListRow } from "../../shared/item-store/people-list.ts";
import { coveredSpansForRecord } from "../../shared/item-store/read.ts";
import type { ItemStoreContents } from "../../shared/item-store/read.ts";
import {
  addLocalDays,
  firstInstantOfLocalDay,
  localDayOf,
} from "../../shared/local-day/rules.ts";
import type {
  ParsedProvenanceWindow,
  ProvenanceCoverageGap,
} from "../section/provenance/rules.ts";
import type { EvidenceBasisItem } from "./evidence-mix/rules.ts";

type CoverageGapInstantSpan = {
  readonly source: string;
  readonly fromMilliseconds: number;
  readonly throughMilliseconds: number;
};

type PlanCoverageGaps = {
  readonly localGaps: readonly ProvenanceCoverageGap[];
  readonly instantGaps: readonly CoverageGapInstantSpan[];
};

function compareUtf8Bytes(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}

function uniqueOrderedUtf8(values: readonly string[]): readonly string[] {
  return [...new Set(values)].toSorted(compareUtf8Bytes);
}

function decimalString(value: number): string {
  return Object.is(value, -0) || value === 0 ? "0" : String(value);
}

function gapsInRangeForSource(
  coverage: ItemStoreContents["coverage"],
  source: string,
  recordId: string,
  peopleListRows: readonly PeopleListRow[],
  rangeStartMilliseconds: number,
  rangeEndMilliseconds: number,
): readonly CoverageGapInstantSpan[] {
  const spans = coveredSpansForRecord(
    coverage,
    source,
    recordId,
    peopleListRows,
  );
  const gaps: CoverageGapInstantSpan[] = [];
  let cursor = rangeStartMilliseconds;

  for (const span of spans) {
    if (span.throughMilliseconds <= rangeStartMilliseconds) continue;
    if (span.fromMilliseconds >= rangeEndMilliseconds) break;
    const from = Math.max(span.fromMilliseconds, rangeStartMilliseconds);
    const through = Math.min(span.throughMilliseconds, rangeEndMilliseconds);
    if (from > cursor) {
      gaps.push({
        source,
        fromMilliseconds: cursor,
        throughMilliseconds: from,
      });
    }
    cursor = Math.max(cursor, through);
  }

  if (cursor < rangeEndMilliseconds) {
    gaps.push({
      source,
      fromMilliseconds: cursor,
      throughMilliseconds: rangeEndMilliseconds,
    });
  }
  return gaps;
}

export function coverageGapsForPlan(input: {
  readonly coverage: ItemStoreContents["coverage"];
  readonly sources: IngestionDeclarations["sources"];
  readonly reflectionSource: string;
  readonly recordId: string;
  readonly peopleListRows: readonly PeopleListRow[];
  readonly window: ParsedProvenanceWindow;
  readonly today: string;
}): PlanCoverageGaps {
  const { timeZone } = input.window;
  const rangeStartMilliseconds = firstInstantOfLocalDay(
    input.window.firstLocalDate,
    timeZone,
  ).getTime();
  const windowEndMilliseconds = firstInstantOfLocalDay(
    addLocalDays(input.window.lastLocalDate, 1),
    timeZone,
  ).getTime();
  const todayStartMilliseconds = firstInstantOfLocalDay(
    input.today,
    timeZone,
  ).getTime();
  const rangeEndMilliseconds = Math.min(
    windowEndMilliseconds,
    todayStartMilliseconds,
  );
  if (rangeEndMilliseconds <= rangeStartMilliseconds) {
    return { localGaps: [], instantGaps: [] };
  }

  const checkedSources = uniqueOrderedUtf8(Object.keys(input.sources)).filter(
    (source) => source !== input.reflectionSource,
  );
  const instantGaps: CoverageGapInstantSpan[] = [];
  const localGaps: ProvenanceCoverageGap[] = [];

  for (const source of checkedSources) {
    const sourceGaps = gapsInRangeForSource(
      input.coverage,
      source,
      input.recordId,
      input.peopleListRows,
      rangeStartMilliseconds,
      rangeEndMilliseconds,
    );
    for (const gap of sourceGaps) {
      instantGaps.push(gap);
      localGaps.push({
        source: gap.source,
        firstLocalDate: localDayOf(gap.fromMilliseconds, timeZone),
        lastLocalDate: localDayOf(gap.throughMilliseconds - 1, timeZone),
      });
    }
  }

  return { localGaps, instantGaps };
}

export function evidenceBasisForPlan(input: {
  readonly storeId: string;
  readonly storeEpoch: StoreEpoch;
  readonly recordId: string;
  readonly window: ParsedProvenanceWindow;
  readonly readThrough: number;
  readonly sources: IngestionDeclarations["sources"];
  readonly reflectionSource: string;
  readonly writtenSources: readonly string[];
  readonly basisItems: readonly EvidenceBasisItem[];
  readonly instantGaps: readonly CoverageGapInstantSpan[];
}): string {
  const declaredSourceNames = uniqueOrderedUtf8(Object.keys(input.sources));
  const writtenSourceNames = uniqueOrderedUtf8(input.writtenSources);
  const itemEntries = input.basisItems
    .toSorted(
      (left, right) =>
        compareUtf8Bytes(left.source, right.source) ||
        compareUtf8Bytes(left.id, right.id),
    )
    .map(
      (item) => [item.source, item.id, item.fingerprint, item.late] as const,
    );
  const gapEntries = input.instantGaps
    .toSorted(
      (left, right) =>
        compareUtf8Bytes(left.source, right.source) ||
        left.fromMilliseconds - right.fromMilliseconds,
    )
    .map(
      (gap) =>
        [
          gap.source,
          decimalString(gap.fromMilliseconds),
          decimalString(gap.throughMilliseconds),
        ] as const,
    );
  const tuple = [
    "chapter-evidence/v2",
    input.storeId,
    decimalString(input.storeEpoch),
    input.recordId,
    input.window.timeZone,
    input.window.firstLocalDate,
    input.window.lastLocalDate,
    decimalString(input.readThrough),
    [declaredSourceNames, input.reflectionSource, writtenSourceNames],
    itemEntries,
    gapEntries,
  ] as const;
  const digest = createHash("sha256")
    .update(JSON.stringify(tuple), "utf8")
    .digest("hex");
  return `v2:sha256:${digest}`;
}
