import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { StoredCoverageClaim } from "./coverage.ts";
import { equalItemSubjects } from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";

export type FirstArrivalSubject = {
  readonly source: string;
  readonly subject: ItemSubject;
  readonly occurredMilliseconds: number;
  readonly arrivedMilliseconds: number;
  readonly operationId: string;
};

type ArrivedLateInput = {
  readonly first: FirstArrivalSubject;
  readonly coverage: readonly StoredCoverageClaim[];
  readonly sequences: ReadonlyMap<string, number>;
  readonly scheduledSources: ReadonlySet<string>;
};

export function scheduledSourcesOf(
  sources: IngestionDeclarations["sources"],
): ReadonlySet<string> {
  const scheduled = new Set<string>();
  for (const [name, source] of Object.entries(sources)) {
    if (Object.hasOwn(source, "scheduled") && source.scheduled === true) {
      scheduled.add(name);
    }
  }
  return scheduled;
}

function covers(
  claim: StoredCoverageClaim,
  first: FirstArrivalSubject,
): boolean {
  return (
    claim.source === first.source &&
    equalItemSubjects(claim.subject, first.subject) &&
    claim.fromMilliseconds <= first.occurredMilliseconds &&
    first.occurredMilliseconds < claim.throughMilliseconds
  );
}

export function arrivedLate(input: ArrivedLateInput): boolean {
  const { first, coverage, sequences, scheduledSources } = input;
  if (
    scheduledSources.has(first.source) &&
    first.occurredMilliseconds > first.arrivedMilliseconds
  ) {
    return false;
  }
  const pushed = sequences.get(first.operationId);
  if (pushed === undefined) return false;
  return coverage.some((claim) => {
    const claimed = sequences.get(claim.operationId);
    return claimed !== undefined && claimed < pushed && covers(claim, first);
  });
}
