import type { ReadIdentityOutcome } from "agent-wiki-core/connector-kit";
import { opaqueCode } from "agent-wiki-core/ingestion";
import type {
  BatchV1,
  IngestionDeclarations,
  OriginalResolver,
} from "agent-wiki-core/ingestion";
import {
  createFixtureOriginalResolver,
  readOpaqueV1Identity,
} from "./fixture-resolver.ts";

export type CalendarRecord = {
  readonly eventUid: string;
  readonly calendarName: string;
  readonly channel: "meeting";
  readonly record: string;
  readonly occurred: string;
  readonly summary: string;
};

const calendarLocatorPattern =
  /^calendar:event\/v([1-9][0-9]*)\.([a-z][a-z0-9]{0,199})$/;

export const calendarConnectorDeclarations: IngestionDeclarations = {
  sources: {
    calendar: {
      channels: ["meeting"],
      countName: { one: "meeting", many: "meetings" },
      locator: { identity: "source-id", versions: [1] },
      scheduled: true,
    },
  },
  kinds: {
    interaction: { text: false },
  },
  families: ["person", "research"],
};

export function makeCalendarLocator(record: CalendarRecord): string {
  const encoded = opaqueCode(new TextEncoder().encode(record.eventUid));
  if (!encoded.ok) {
    throw new Error(
      "Calendar eventUid exceeded the 124-byte opaqueCode limit. Repair: declare a new versioned digest scheme (for example v2 over a fixed-width SHA-256 digest of the native UID) while preserving existing v1 identities, and never truncate the UID.",
    );
  }
  return `calendar:event/v1.${encoded.code}`;
}

export function calendarItemOf(record: CalendarRecord): {
  readonly id: string;
  readonly occurred: string;
  readonly locator: string;
} {
  const locator = makeCalendarLocator(record);
  const reference = locator.slice("calendar:".length);
  return {
    id: `${reference}:${record.record}`,
    occurred: record.occurred,
    locator,
  };
}

export function readCalendarIdentity(locator: string): ReadIdentityOutcome {
  return readOpaqueV1Identity(locator, calendarLocatorPattern);
}

export function createCalendarFixtureResolver(
  fixturePath: string,
): OriginalResolver {
  return createFixtureOriginalResolver({
    fixturePath,
    idField: "eventUid",
    textField: "summary",
    readIdentity: readCalendarIdentity,
  });
}

export function buildCalendarBatch(
  records: readonly CalendarRecord[],
  window: { readonly from: string; readonly through: string },
): BatchV1 {
  const uniqueRecords = [...new Set(records.map((entry) => entry.record))];
  return {
    version: 1,
    source: "calendar",
    window,
    records: uniqueRecords,
    items: records.map((entry) => {
      const item = calendarItemOf(entry);
      return {
        id: item.id,
        kind: "interaction",
        record: entry.record,
        locator: item.locator,
        occurred: item.occurred,
        channel: entry.channel,
      };
    }),
  };
}
