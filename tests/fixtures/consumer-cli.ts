import { readFileSync, writeFileSync } from "node:fs";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import type {
  MemoryBlockSeed,
  MemoryNoteSurface,
  MemoryNoteSurfaceSeed,
  MemoryRecordSeed,
} from "agent-wiki-core/note-surface-kit";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type {
  NoteLocation,
  NoteSurface,
  NoteSurfaceFactory,
  ObservedAppearance,
  RecordId,
  SectionHeading,
  SurfaceProfile,
} from "agent-wiki-core/notes";
import { exampleDeclarationsOracle } from "../support/ingestion.ts";
import {
  parseJson,
  readNullableString,
  readObject,
  readString,
} from "../support/json.ts";
import { fixtureWiki } from "./consumer.ts";
import {
  clockFromEnv,
  fixtureRelationshipSettings,
} from "./relationship-settings.ts";

function readObservedAppearance(
  value: unknown,
  path: string,
): ObservedAppearance {
  const record = readObject(value, path, (fields) => fields);
  const kind = readString(record["kind"], `${path}.kind`);
  if (kind === "plain") return { kind: "plain" };
  if (kind === "callout") {
    const callout = readString(record["callout"], `${path}.callout`);
    const folded = record["folded"];
    if (typeof folded !== "boolean") {
      throw new Error(`Expected boolean at ${path}.folded.`);
    }
    const hasClosingLine = record["hasClosingLine"];
    if (typeof hasClosingLine !== "boolean") {
      throw new Error(`Expected boolean at ${path}.hasClosingLine.`);
    }
    const titleNote = readNullableString(
      record["titleNote"],
      `${path}.titleNote`,
    );
    return { kind: "callout", callout, titleNote, folded, hasClosingLine };
  }
  if (kind === "malformed") {
    const detail = readString(record["detail"], `${path}.detail`);
    return { kind: "malformed", detail };
  }
  throw new Error(`Unexpected appearance kind "${kind}" at ${path}.`);
}

function readBlockSeed(value: unknown, path: string): MemoryBlockSeed {
  const record = readObject(value, path, (fields) => fields);
  const plain = readNullableString(record["plain"], `${path}.plain`);
  const key =
    record["key"] === undefined
      ? undefined
      : readString(record["key"], `${path}.key`);
  const appearance =
    record["appearance"] === undefined
      ? undefined
      : readObservedAppearance(record["appearance"], `${path}.appearance`);
  const adapterKey =
    record["adapterKey"] === undefined
      ? undefined
      : readNullableString(record["adapterKey"], `${path}.adapterKey`);
  const nativeBytes =
    record["nativeBytes"] === undefined
      ? undefined
      : readString(record["nativeBytes"], `${path}.nativeBytes`);
  const lineValue = record["line"];
  const line =
    lineValue === undefined
      ? undefined
      : lineValue === null
        ? null
        : typeof lineValue === "number"
          ? lineValue
          : (() => {
              throw new Error(`Expected number or null at ${path}.line.`);
            })();
  return {
    plain,
    ...(key === undefined ? {} : { key }),
    ...(appearance === undefined ? {} : { appearance }),
    ...(adapterKey === undefined ? {} : { adapterKey }),
    ...(nativeBytes === undefined ? {} : { nativeBytes }),
    ...(line === undefined ? {} : { line }),
  };
}

function readLocation(value: unknown, path: string): NoteLocation {
  return readObject(value, path, (fields) => ({
    label: readString(fields["label"], `${path}.label`),
    href: readNullableString(fields["href"], `${path}.href`),
  }));
}

function readRecordSeed(value: unknown, path: string): MemoryRecordSeed {
  const record = readObject(value, path, (fields) => fields);
  const recordId = readString(record["recordId"], `${path}.recordId`);
  const family = readString(record["family"], `${path}.family`);
  const location =
    record["location"] === undefined
      ? undefined
      : readLocation(record["location"], `${path}.location`);
  const title =
    record["title"] === undefined
      ? undefined
      : readNullableString(record["title"], `${path}.title`);
  const headerFields =
    record["headerFields"] === undefined
      ? undefined
      : readObject(record["headerFields"], `${path}.headerFields`, (f) => f);
  const sectionsRecord =
    record["sections"] === undefined
      ? undefined
      : readObject(record["sections"], `${path}.sections`, (f) => f);
  const sections: Record<SectionHeading, readonly MemoryBlockSeed[]> = {};
  if (sectionsRecord !== undefined) {
    for (const [heading, rawBlocks] of Object.entries(sectionsRecord)) {
      if (!Array.isArray(rawBlocks)) {
        throw new Error(`Expected array at ${path}.sections.${heading}.`);
      }
      sections[heading] = rawBlocks.map((entry, index) =>
        readBlockSeed(entry, `${path}.sections.${heading}[${String(index)}]`),
      );
    }
  }
  return {
    recordId,
    family,
    ...(location === undefined ? {} : { location }),
    ...(title === undefined ? {} : { title }),
    ...(headerFields === undefined ? {} : { headerFields }),
    ...(sectionsRecord === undefined ? {} : { sections }),
  };
}

function readProfilePatch(
  value: unknown,
  path: string,
): Partial<SurfaceProfile> {
  const record = readObject(value, path, (fields) => fields);
  const rawNotes = record["notes"];
  if (rawNotes === undefined) return {};
  if (rawNotes !== "files" && rawNotes !== "remote") {
    throw new Error(`Expected "files" or "remote" at ${path}.notes.`);
  }
  return { notes: rawNotes };
}

function readMemorySeedFile(path: string): MemoryNoteSurfaceSeed {
  const parsed = readObject(
    parseJson(readFileSync(path, "utf8"), path),
    path,
    (fields) => fields,
  );
  const profile =
    parsed["profile"] === undefined
      ? undefined
      : readProfilePatch(parsed["profile"], `${path}.profile`);
  const wikiRoot =
    parsed["wikiRoot"] === undefined
      ? undefined
      : readString(parsed["wikiRoot"], `${path}.wikiRoot`);
  const adapterKeys =
    parsed["adapterKeys"] === undefined
      ? undefined
      : typeof parsed["adapterKeys"] === "boolean"
        ? parsed["adapterKeys"]
        : (() => {
            throw new Error(`Expected boolean at ${path}.adapterKeys.`);
          })();
  const rawRecords = parsed["records"];
  const records =
    rawRecords === undefined
      ? undefined
      : Array.isArray(rawRecords)
        ? rawRecords.map((entry, index) =>
            readRecordSeed(entry, `${path}.records[${String(index)}]`),
          )
        : (() => {
            throw new Error(`Expected array at ${path}.records.`);
          })();
  return {
    ...(profile === undefined ? {} : { profile }),
    ...(wikiRoot === undefined ? {} : { wikiRoot }),
    ...(adapterKeys === undefined ? {} : { adapterKeys }),
    ...(records === undefined ? {} : { records }),
  };
}

async function persistMemorySurface(
  seedPath: string,
  seed: MemoryNoteSurfaceSeed,
  surface: MemoryNoteSurface,
  recordId: RecordId,
  section: SectionHeading,
): Promise<MemoryNoteSurfaceSeed> {
  const readBack = await surface.read(recordId, section);
  if (readBack.kind !== "read") {
    throw new Error(
      `Failed to read back record "${recordId}" after written publish: ${readBack.kind} (${readBack.fault.kind}).`,
    );
  }
  const updatedBlocks: MemoryBlockSeed[] = readBack.note.blocks.map((block) => {
    const nativeBytes = surface.nativeBytesOf(recordId, section, block.key);
    return {
      key: block.key,
      plain: block.plain,
      appearance: block.appearance,
      adapterKey: block.adapterKey,
      ...(nativeBytes === null ? {} : { nativeBytes }),
      ...(block.line === undefined ? {} : { line: block.line }),
    };
  });
  const nextRecords = (seed.records ?? []).map((record) =>
    record.recordId !== recordId
      ? record
      : {
          ...record,
          headerFields: readBack.note.context.headerFields,
          sections: {
            ...record.sections,
            [section]: updatedBlocks,
          },
        },
  );
  const nextSeed: MemoryNoteSurfaceSeed = { ...seed, records: nextRecords };
  writeFileSync(seedPath, `${JSON.stringify(nextSeed, null, 2)}\n`, "utf8");
  return nextSeed;
}

function persistedMemorySurfaceFactory(seedPath: string): NoteSurfaceFactory {
  let currentSeed = readMemorySeedFile(seedPath);
  const surface = memoryNoteSurface(currentSeed);
  const wrapped: NoteSurface = {
    get profile() {
      return surface.profile;
    },
    list: (options) => surface.list(options),
    read: (recordId, section, options) =>
      surface.read(recordId, section, options),
    prepare: (input) => surface.prepare(input),
    preflight: (prepared, signal) => surface.preflight(prepared, signal),
    async publish(prepared, run) {
      const outcome = await surface.publish(prepared, run);
      if (outcome.kind === "written") {
        currentSeed = await persistMemorySurface(
          seedPath,
          currentSeed,
          surface,
          prepared.recordId,
          prepared.section,
        );
      }
      return outcome;
    },
    landed: (savedName) => surface.landed(savedName),
    removeSavedFile: (savedName) => surface.removeSavedFile(savedName),
  };
  return () => wrapped;
}

if (import.meta.main) {
  const memorySeedPath = process.env["FIXTURE_WIKI_MEMORY_SEED"];
  const calendarTimeZone = process.env["FIXTURE_WIKI_TIME_ZONE"];
  const familyClock = clockFromEnv("FIXTURE_WIKI_FAMILY_CLOCK");
  const ingestionClock = clockFromEnv("FIXTURE_WIKI_INGESTION_CLOCK");
  const unconfirmedReadBack =
    process.env["FIXTURE_WIKI_UNCONFIRMED_READBACK"] === "1";
  const locatorSchemeEnabled =
    process.env["FIXTURE_WIKI_LOCATOR_SCHEME"] === "1";
  const rawFamilies = process.env["FIXTURE_WIKI_FAMILIES"];
  const ingestionFamilies =
    rawFamilies !== undefined && rawFamilies.trim() !== ""
      ? rawFamilies
          .split(",")
          .map((entry) => entry.trim())
          .filter((entry) => entry !== "")
      : undefined;
  const schemedChatSources: IngestionDeclarations["sources"] = {
    ...exampleDeclarationsOracle.sources,
    chat: {
      channels: ["direct", "group"],
      countName: { one: "text", many: "texts" },
      locator: { identity: "source-id", versions: [1] },
    },
  };

  const listedSources = locatorSchemeEnabled
    ? schemedChatSources
    : exampleDeclarationsOracle.sources;
  const ingestionSources =
    process.env["FIXTURE_WIKI_SCHEDULED_CALENDAR"] === "1"
      ? {
          ...listedSources,
          calendar: { channels: ["meeting"], scheduled: true as const },
        }
      : locatorSchemeEnabled
        ? schemedChatSources
        : undefined;

  const suite = process.env["FIXTURE_WIKI_SUITE"];

  await fixtureWiki({
    environment:
      process.env["FIXTURE_DROP_UNATTENDED"] === "1"
        ? { ...process.env, WIKI_UNATTENDED: undefined }
        : process.env,
    ...(suite !== undefined && suite !== "" ? { suite } : {}),
    ...(calendarTimeZone !== undefined && calendarTimeZone !== ""
      ? { calendar: { timeZone: calendarTimeZone } }
      : {}),
    ...(familyClock === undefined ? {} : { familyClock }),
    ingestion: process.env["FIXTURE_WIKI_INGESTION"] === "on",
    stateOnly: process.env["FIXTURE_WIKI_STATE_ONLY"] === "on",
    ...(ingestionFamilies === undefined ? {} : { ingestionFamilies }),
    ...(ingestionSources === undefined ? {} : { ingestionSources }),
    ...(ingestionClock === undefined ? {} : { ingestionClock }),
    ...(process.env["FIXTURE_WIKI_RELATIONSHIP"] === "on"
      ? { relationship: fixtureRelationshipSettings() }
      : {}),
    ...(memorySeedPath !== undefined && memorySeedPath !== ""
      ? { noteSurface: persistedMemorySurfaceFactory(memorySeedPath) }
      : {}),
    ...(unconfirmedReadBack
      ? {
          stateHandle: (state) => ({
            descriptor: state.descriptor,
            report: state.report,
            history: state.history,
            transaction: (context, declaration, work) =>
              state.transaction(
                context,
                declaration,
                (transaction, published) =>
                  work(
                    {
                      ...transaction,
                      record: (effect, operation) =>
                        transaction.record(effect, operation, () =>
                          Promise.resolve(false),
                        ),
                    },
                    published,
                  ),
              ),
          }),
        }
      : {}),
  }).process(process.argv.slice(2));
}
