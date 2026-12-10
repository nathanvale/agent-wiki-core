import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type { BlockAppearance } from "../../src/note-surface/rules.ts";
import { buildGeneratedBlocks } from "../../src/relationship/generated-blocks/rules.ts";
import { parseWeeklyLogFiles } from "../../src/relationship/weekly-log/parse/rules.ts";
import {
  type WeeklyLogRow,
  parseLogRowId,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../../src/relationship/weekly-log/rules.ts";
import {
  parseContactSourceName,
  parseStoreArrival,
} from "../../src/shared/generated-blocks/rules.ts";
import {
  isoWeekOfLocalDay,
  parseLocalDay,
  parseTimeZoneName,
  parseWeeklyLogFileKey,
} from "../../src/shared/local-day/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";

export function testRelationshipSettings(
  timeZone: string,
): RelationshipSettings {
  return {
    sectionHeading: "Relationship",
    labelWords: ["needy"],
    toneWords: ["always"],
    writtenSources: ["chat"],
    emptyHeadings: [],
    timeZone,
    reflectionSource: "reflection",
    reflectionKind: "own-words",
  };
}

export function makeLogLine(input: {
  readonly id: string;
  readonly date: string;
  readonly record?: string;
  readonly kind: string;
  readonly what: string;
  readonly event?: string;
  readonly level?: string;
}): string {
  const day = parseLocalDay(input.date);
  if (day === null) throw new Error(`Invalid day: ${input.date}`);
  return [
    input.id,
    input.date,
    isoWeekOfLocalDay(day).week,
    input.record ?? "person_ada_example",
    input.kind,
    input.what,
    input.event ?? "-",
    "chat:msg-1",
    "-",
    "-",
    input.level ?? "normal",
    "-",
  ].join("\t");
}

export function writeWeeklyLog(
  wiki: string,
  lines: readonly string[],
): readonly WeeklyLogRow[] {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const text = `${[weeklyLogHeader, ...lines].join("\n")}\n`;
  writeFileSync(join(dir, "2026.tsv"), text);
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) throw new Error("Invalid path");
  const parsed = parseWeeklyLogFiles([{ path, fileKey, text }]);
  if (parsed.findings.length > 0) {
    throw new Error(parsed.findings.map((f) => f.detail).join("; "));
  }
  return parsed.rows;
}

export async function seedGeneratedBlocksOnDisk(input: {
  readonly wiki: string;
  readonly stateHome: string;
  readonly timeZone: string;
  readonly writtenAt: Date;
  readonly rows: readonly WeeklyLogRow[];
  readonly storeArrival: number;
  readonly birthdays?: readonly {
    readonly date: string;
    readonly source: string;
  }[];
  readonly legacyRead?: string;
  readonly noteLevel?: "normal" | "high";
}): Promise<string> {
  const zone = parseTimeZoneName(input.timeZone);
  const store = parseStoreArrival(input.storeArrival);
  if (zone === null || store === null) throw new Error("Invalid seed config");
  const lastRowId = input.rows.at(-1)?.id ?? parseLogRowId("L1");
  const cursor = {
    logRow:
      input.rows.length === 0 || lastRowId === null
        ? ({ kind: "none" } as const)
        : ({ kind: "row", id: lastRowId } as const),
    store,
  };
  const built = buildGeneratedBlocks({
    recordId: "person_ada_example",
    now: input.writtenAt,
    timeZone: zone,
    noteLevel: input.noteLevel ?? "normal",
    allRecordRows: input.rows,
    eligibleItems: [],
    scheduledSources: new Set(["calendar"]),
    cues: [],
    existingChapterKeys: new Set(),
    ...(input.birthdays === undefined
      ? {}
      : {
          birthdays: input.birthdays.map((b) => {
            const date = parseLocalDay(b.date);
            const contactSource = parseContactSourceName(b.source);
            if (date === null || contactSource === null) {
              throw new Error("Invalid birthday");
            }
            return { date, contactSource };
          }),
        }),
    readThrough: cursor,
  });
  const writtenAtIso = new Date(built.buildMinuteMs).toISOString();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: input.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(new Date(built.buildMinuteMs))
    .reduce<Record<string, string>>((acc, p) => {
      acc[p.type] = p.value;
      return acc;
    }, {});
  const rebuiltAt = `${parts["year"]}-${parts["month"]}-${parts["day"]}T${parts["hour"]}:${parts["minute"]}`;
  const appearance: BlockAppearance = { kind: "generated", rebuiltAt };
  const briefFields =
    input.legacyRead === undefined
      ? built.brief.fields
      : input.legacyRead === ""
        ? built.brief.fields.replace(/; read .*$/, "")
        : built.brief.fields.replace(
            /; read .*$/,
            `; read ${input.legacyRead}`,
          );

  const seedCli = fixtureWiki({
    environment: { XDG_STATE_HOME: input.stateHome },
    ingestion: true,
    relationship: testRelationshipSettings(input.timeZone),
    calendar: { timeZone: input.timeZone, clock: () => input.writtenAt },
  });
  const access = seedCli.sectionAccessFor(input.wiki);
  const baseOutcome = await readSection(
    access,
    "person_ada_example",
    "Relationship",
  );
  if (baseOutcome.kind !== "read") {
    throw new Error(`Seed readSection failed: ${baseOutcome.kind}`);
  }
  const fields: Record<string, string> = { "The story so far": briefFields };
  if (input.legacyRead === undefined) {
    fields["Coming up"] = built.comingUp.fields;
  }
  const outcome = publishSection(access, {
    commandIdentity: "fixture-wiki.brief.refresh",
    base: baseOutcome.section,
    privacy: input.noteLevel ?? "normal",
    edit: [
      {
        kind: "put",
        block: {
          key: "The story so far",
          plain: built.brief.plain,
          appearance,
        },
      },
      ...(input.legacyRead === undefined
        ? [
            {
              kind: "put" as const,
              block: {
                key: "Coming up",
                plain: built.comingUp.plain,
                appearance,
              },
            },
          ]
        : []),
    ],
    fields,
    headerFields: [],
  });
  if (outcome.kind !== "ready") {
    throw new Error(`Seed publish failed: ${outcome.kind}`);
  }
  const committed = await outcome.publication.commit({
    writtenAt: writtenAtIso,
    operationId: `seed-${writtenAtIso}`,
  });
  if (committed.kind !== "written") {
    throw new Error(`Seed commit failed: ${committed.kind}`);
  }
  return baseOutcome.section.note.location.label;
}
