import { equalItemSubjects } from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";
import type { PeopleListRow } from "./people-list.ts";

export type StoredCoverageClaim = {
  readonly operationId: string;
  readonly source: string;
  readonly subject: ItemSubject;
  readonly from: string;
  readonly through: string;
  readonly fromMilliseconds: number;
  readonly throughMilliseconds: number;
};

type CoverageSpan = {
  readonly fromMilliseconds: number;
  readonly throughMilliseconds: number;
};

function mergeCoverageSpans(rawSpans: readonly CoverageSpan[]): CoverageSpan[] {
  const ordered = rawSpans.toSorted(
    (left, right) => left.fromMilliseconds - right.fromMilliseconds,
  );
  const spans: CoverageSpan[] = [];
  for (const span of ordered) {
    const last = spans.at(-1);
    if (
      last !== undefined &&
      span.fromMilliseconds <= last.throughMilliseconds
    ) {
      spans[spans.length - 1] = {
        fromMilliseconds: last.fromMilliseconds,
        throughMilliseconds: Math.max(
          last.throughMilliseconds,
          span.throughMilliseconds,
        ),
      };
    } else {
      spans.push({
        fromMilliseconds: span.fromMilliseconds,
        throughMilliseconds: span.throughMilliseconds,
      });
    }
  }
  return spans;
}

export function coveredSpans(
  coverage: readonly StoredCoverageClaim[],
  source: string,
  subject: ItemSubject,
): CoverageSpan[] {
  return mergeCoverageSpans(
    coverage
      .filter(
        (claim) =>
          claim.source === source && equalItemSubjects(claim.subject, subject),
      )
      .map((claim) => ({
        fromMilliseconds: claim.fromMilliseconds,
        throughMilliseconds: claim.throughMilliseconds,
      })),
  );
}

function clippedPartySpans(
  claims: readonly StoredCoverageClaim[],
  row: PeopleListRow,
): CoverageSpan[] {
  const result: CoverageSpan[] = [];
  for (const claim of claims) {
    if (claim.subject.kind !== "party" || claim.subject.party !== row.party) {
      continue;
    }
    const fromMilliseconds =
      row.fromMilliseconds === null
        ? claim.fromMilliseconds
        : Math.max(claim.fromMilliseconds, row.fromMilliseconds);
    const throughMilliseconds =
      row.throughMilliseconds === null
        ? claim.throughMilliseconds
        : Math.min(claim.throughMilliseconds, row.throughMilliseconds);
    if (fromMilliseconds < throughMilliseconds) {
      result.push({ fromMilliseconds, throughMilliseconds });
    }
  }
  return result;
}

export function coveredSpansForRecord(
  coverage: readonly StoredCoverageClaim[],
  source: string,
  record: string,
  peopleListRows: readonly PeopleListRow[],
): CoverageSpan[] {
  const sourceClaims = coverage.filter((claim) => claim.source === source);
  const spans: CoverageSpan[] = [];
  for (const claim of sourceClaims) {
    if (claim.subject.kind === "record" && claim.subject.record === record) {
      spans.push({
        fromMilliseconds: claim.fromMilliseconds,
        throughMilliseconds: claim.throughMilliseconds,
      });
    }
  }
  for (const row of peopleListRows) {
    if (row.record !== record) continue;
    spans.push(...clippedPartySpans(sourceClaims, row));
  }
  return mergeCoverageSpans(spans);
}

export function coverageGapsBetween(
  spans: readonly CoverageSpan[],
): CoverageSpan[] {
  return spans.slice(1).map((span, index) => ({
    fromMilliseconds: spans[index]?.throughMilliseconds ?? 0,
    throughMilliseconds: span.fromMilliseconds,
  }));
}
