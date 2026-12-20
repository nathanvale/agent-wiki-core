import { resolveOptionalItemStore } from "../shared/item-store/blocks.ts";
import { parseSuiteFolder, type SuiteFolder } from "../shared/state-folders.ts";
import type { StoredCoverageClaim } from "../shared/item-store/coverage.ts";
import type { StoredItemConsent } from "../shared/item-store/item-consent.ts";
import type {
  ItemCompletionState,
  ItemDueState,
  ItemEventTime,
} from "../shared/item-store/item-state.ts";
import type { ItemSubject } from "../shared/item-store/item-subject.ts";
import type { StoredItemRevision } from "../shared/item-store/read.ts";
import { readStoredItemsIn } from "../shared/item-store/read-items.ts";
import type { StoredItemWithHistory } from "../shared/item-store/read-items.ts";
import { initialStoreEpoch } from "./batch/retractions/rules.ts";
import { parseReadStoredItemsOptions } from "./read-items/rules.ts";
import type {
  ReadStoredItemsOptions,
  ReadStoredItemsOutcome,
  StoredCoverageView,
  StoredItemCompletion,
  StoredItemConsentView,
  StoredItemDue,
  StoredItemEventTime,
  StoredItemRevisionView,
  StoredItemSubject,
  StoredItemView,
} from "./read-items/rules.ts";

function toStoredItemSubject(subject: ItemSubject): StoredItemSubject {
  switch (subject.kind) {
    case "record":
      return { kind: "record", record: subject.record };
    case "party":
      return { kind: "party", party: subject.party };
    default: {
      const unhandled: never = subject;
      return unhandled;
    }
  }
}

function toStoredItemEventTime(eventTime: ItemEventTime): StoredItemEventTime {
  switch (eventTime.kind) {
    case "dated":
      return { kind: "dated", occurred: eventTime.occurred };
    case "undated":
      return { kind: "undated" };
    default: {
      const unhandled: never = eventTime;
      return unhandled;
    }
  }
}

function toStoredItemDue(due: ItemDueState | null): StoredItemDue | null {
  if (due === null) return null;
  switch (due.kind) {
    case "day": {
      const day: string = due.day;
      return { kind: "day", day };
    }
    case "instant":
      return { kind: "instant", at: due.at };
    default: {
      const unhandled: never = due;
      return unhandled;
    }
  }
}

function toStoredItemCompletion(
  completion: ItemCompletionState | null,
): StoredItemCompletion | null {
  if (completion === null) return null;
  switch (completion.kind) {
    case "open":
      return { kind: "open" };
    case "completed":
      return { kind: "completed", at: completion.at ?? null };
    default: {
      const unhandled: never = completion;
      return unhandled;
    }
  }
}

function toStoredItemConsentView(
  consent: StoredItemConsent,
): StoredItemConsentView {
  switch (consent.kind) {
    case "none":
      return { kind: "none" };
    case "recorded": {
      const recorded: string = consent.value.recorded;
      return {
        kind: "recorded",
        from: consent.value.from,
        recorded,
        reference: consent.value.reference ?? null,
      };
    }
    default: {
      const unhandled: never = consent;
      return unhandled;
    }
  }
}

function toStoredItemRevisionView(
  revision: StoredItemRevision,
): StoredItemRevisionView {
  return {
    fingerprint: revision.fingerprint,
    kind: revision.kind,
    subject: toStoredItemSubject(revision.subject),
    locator: revision.locator,
    eventTime: toStoredItemEventTime(revision.eventTime),
    createdAt: revision.createdAt === null ? null : revision.createdAt.at,
    due: toStoredItemDue(revision.due),
    completion: toStoredItemCompletion(revision.completion),
    originKey: revision.originKey,
    channel: revision.channel,
    text: revision.text,
    refersTo:
      revision.refersTo === null
        ? null
        : {
            from: revision.refersTo.from,
            through: revision.refersTo.through,
          },
    consent: toStoredItemConsentView(revision.consent),
    arrival: revision.arrival,
    arrivedAt: revision.arrivedAt,
  };
}

function toStoredItemView(entry: StoredItemWithHistory): StoredItemView {
  const firstRevision = toStoredItemRevisionView(entry.revisions[0]);
  const laterRevisions = entry.revisions.slice(1).map(toStoredItemRevisionView);
  const current = toStoredItemRevisionView(entry.current);
  return {
    ...current,
    source: entry.current.source,
    id: entry.current.id,
    eligibility: entry.eligibility,
    revisions: [firstRevision, ...laterRevisions],
  };
}

function toStoredCoverageView(claim: StoredCoverageClaim): StoredCoverageView {
  return {
    source: claim.source,
    subject: toStoredItemSubject(claim.subject),
    from: claim.from,
    through: claim.through,
  };
}

export function readStoredItems(
  options: ReadStoredItemsOptions,
): ReadStoredItemsOutcome {
  const parsed = parseReadStoredItemsOptions(options);
  if (!parsed.ok) {
    return {
      kind: "refused",
      reason: parsed.reason,
      message: parsed.message,
    };
  }
  let suite: SuiteFolder | undefined;
  if (parsed.value.suite !== undefined) {
    const parsedSuite = parseSuiteFolder(parsed.value.suite);
    if (!parsedSuite.ok) {
      return {
        kind: "refused",
        reason: "invalid-filter",
        message: parsedSuite.message,
      };
    }
    suite = parsedSuite.value;
  }
  const resolved = resolveOptionalItemStore({
    cli: parsed.value.cli,
    wikiRoot: parsed.value.wikiRoot,
    environment: parsed.value.environment,
    ...(suite === undefined ? {} : { suite }),
  });
  switch (resolved.kind) {
    case "none": {
      const storeEpoch: number = initialStoreEpoch;
      return {
        kind: "no-store",
        storeId: null,
        storeEpoch,
      };
    }
    case "refused":
      return {
        kind: "refused",
        reason: "store-selection",
        message: resolved.message,
      };
    case "store": {
      const read = readStoredItemsIn(resolved.selection, parsed.value.request);
      switch (read.kind) {
        case "items": {
          const storeEpoch: number = read.storeEpoch;
          return {
            kind: "items",
            storeId: resolved.selection.storeId,
            storeEpoch,
            readThrough: read.readThrough,
            items: read.items.map(toStoredItemView),
            coverage: read.coverage.map(toStoredCoverageView),
          };
        }
        case "no-store": {
          const storeEpoch: number = read.storeEpoch;
          return {
            kind: "no-store",
            storeId: resolved.selection.storeId,
            storeEpoch,
          };
        }
        case "refused":
          return {
            kind: "refused",
            reason: read.reason,
            message: read.message,
          };
        default: {
          const unhandled: never = read;
          return unhandled;
        }
      }
    }
    default: {
      const unhandled: never = resolved;
      return unhandled;
    }
  }
}
