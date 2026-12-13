import { createHash } from "node:crypto";
import { expect } from "bun:test";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { firstStoreId, pushArguments } from "./ingestion-wiki.ts";
import { readObject } from "./json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  draftChapterPlainWith,
  type RecordedBlockSpec,
} from "./relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

export function readRecordsArray(
  value: unknown,
  label: string,
): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value)) {
    throw new Error(`Expected array at ${label}.`);
  }
  return value.map((entry, index) =>
    readObject(entry, `${label}[${String(index)}]`, (record) => record),
  );
}

export const expectedThreeQuestions = [
  "Was there time together that was not logged?",
  "What was one warm moment from this chapter window?",
  "Is anything unresolved between you?",
] as const;

export const emptyEvidenceMix = {
  counted: [],
  contactEpisodes: { written: 0, other: 0, byChannel: [] },
  reflections: 0,
  rememberedLater: 0,
  forEarlierChapters: [],
  items: [],
  questions: [],
} as const;

export const emptyFactLists = {
  staleFacts: [],
  uncitedFactRows: [],
  withheldRows: [],
  foldDue: [],
  volumeStems: [],
  archetypes: [],
  archetypesFrom: "none",
  patternCandidates: [],
  confirmedPatterns: [],
  reconfirm: [],
  sharedKinds: [],
  draftLevel: "normal",
  cues: [
    { label: "Next", kinds: [] },
    { label: "Open loop", kinds: [] },
  ],
  lenses: [],
  archetypeFields: [],
} as const;

export function oracleBasis(tuple: readonly unknown[]): string {
  const digest = createHash("sha256")
    .update(JSON.stringify(tuple), "utf8")
    .digest("hex");
  return `v2:sha256:${digest}`;
}

export function oracleItemFingerprint(fields: Record<string, unknown>): string {
  const ordered = Object.entries(fields)
    .filter(([, entry]) => entry !== undefined)
    .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const canonical = `{${ordered
    .map(([key, value]) => {
      if (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
      ) {
        const inner = Object.entries(value)
          .toSorted(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          )
          .map(
            ([innerKey, innerValue]) =>
              `${JSON.stringify(innerKey)}:${JSON.stringify(innerValue)}`,
          )
          .join(",");
        return `${JSON.stringify(key)}:{${inner}}`;
      }
      return `${JSON.stringify(key)}:${JSON.stringify(value)}`;
    })
    .join(",")}}`;
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function oracleEmptyPlanFields(options: {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
  readonly timeZone: string;
  readonly gapFirstLocalDate: string;
  readonly gapLastLocalDate: string;
  readonly gapFromIso: string;
  readonly gapThroughIso: string;
  readonly summaryDates: string;
  readonly skipped?: string;
  readonly danglingLocators?: readonly {
    readonly chapterKey: string;
    readonly count: number;
  }[];
}) {
  const fromMs = String(Date.parse(options.gapFromIso));
  const throughMs = String(Date.parse(options.gapThroughIso));
  const evidenceBasis = oracleBasis([
    "chapter-evidence/v2",
    firstStoreId,
    "0",
    "person_ada",
    options.timeZone,
    options.firstLocalDate,
    options.lastLocalDate,
    "0",
    [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
    [],
    [
      ["chat", fromMs, throughMs],
      ["mail", fromMs, throughMs],
    ],
  ]);
  const skippedPart =
    options.skipped === undefined ? "" : `skipped ${options.skipped}; `;
  const gapSpan =
    options.gapFirstLocalDate === options.gapLastLocalDate
      ? options.gapFirstLocalDate
      : `${options.gapFirstLocalDate} to ${options.gapLastLocalDate}`;
  return {
    ...emptyEvidenceMix,
    coverageGaps: [
      {
        source: "chat",
        firstLocalDate: options.gapFirstLocalDate,
        lastLocalDate: options.gapLastLocalDate,
      },
      {
        source: "mail",
        firstLocalDate: options.gapFirstLocalDate,
        lastLocalDate: options.gapLastLocalDate,
      },
    ],
    danglingLocators: options.danglingLocators ?? [],
    ...emptyFactLists,
    readThrough: 0,
    evidenceBasis,
    summaryStem: `${options.summaryDates} · no messages · 2 gaps`,
    provenanceStem: `window ${options.firstLocalDate} to ${options.lastLocalDate} ${options.timeZone}; ${skippedPart}counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps chat ${gapSpan}, mail ${gapSpan}; read-through 0; evidence basis ${evidenceBasis}`,
  };
}

export async function pushBatchInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  batch: unknown,
): Promise<void> {
  const outcome = await cli.inProcess(pushArguments(wiki, batch));
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from ingestion-batch push.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
}

export async function runChapterPlanInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  record = "person_ada",
): Promise<unknown> {
  const outcome = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    record,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  return outcome.envelope.result.data;
}

type PlanOptions = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly clock: string;
  readonly chapterLength?: "monthly" | "quarterly";
  readonly timeZone?: string;
};

export async function planInProcess(options: PlanOptions) {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: options.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
      ...(options.chapterLength === undefined
        ? {}
        : { chapterLength: options.chapterLength }),
      clock: () => new Date(options.clock),
    },
  });
  return runChapterPlanInProcess(cli, options.wiki, "person_ada");
}

export function recordedChapter(options: {
  readonly key: string;
  readonly heading: string;
  readonly summaryLine: string;
  readonly window: string;
  readonly approved: string | null;
  readonly appearance: "approved" | "draft";
  readonly skipped?: string;
  readonly readThrough?: string;
}): RecordedBlockSpec {
  const fields = chapterFields({
    window: options.window,
    ...(options.skipped === undefined ? {} : { skipped: options.skipped }),
    ...(options.readThrough === undefined
      ? {}
      : { readThrough: options.readThrough }),
    counted: "12 texts",
    writtenEpisodes: "2",
    otherEpisodes: "0",
    reflections: "0",
    approved: options.approved,
  });
  const plain =
    options.appearance === "draft"
      ? draftChapterPlainWith(options.heading, options.summaryLine)
      : approvedChapterPlainWith(options.heading, options.summaryLine);
  return {
    key: options.key,
    plain,
    appearance: options.appearance,
    fields,
  };
}

const oracleFullMonths =
  "January February March April May June July August September October November December".split(
    " ",
  );
const oracleShortMonths =
  "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

export function addDaysUtc(isoDay: string, delta: number): string {
  const [year, month, day] = isoDay.split("-").map(Number);
  const shifted = new Date(
    Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + delta),
  );
  return shifted.toISOString().slice(0, 10);
}

export function oraclePeriodEndAfter(
  previousLastLocalDate: string,
  chapterLength: "monthly" | "quarterly",
): string {
  const dayAfter = addDaysUtc(previousLastLocalDate, 1);
  const year = Number.parseInt(dayAfter.slice(0, 4), 10);
  const month = Number.parseInt(dayAfter.slice(5, 7), 10);
  const day = Number.parseInt(dayAfter.slice(8, 10), 10);
  if (chapterLength === "monthly") {
    const endYear = day === 1 ? year : month === 12 ? year + 1 : year;
    const endMonth = day === 1 ? month : (month % 12) + 1;
    const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
    return `${String(endYear).padStart(4, "0")}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  }
  const quarterStart = Math.floor((month - 1) / 3) * 3 + 1;
  const isQuarterStart = day === 1 && month === quarterStart;
  const targetStartMonth = isQuarterStart
    ? quarterStart
    : quarterStart + 3 > 12
      ? 1
      : quarterStart + 3;
  const targetYear = !isQuarterStart && quarterStart + 3 > 12 ? year + 1 : year;
  const endMonth = targetStartMonth + 2;
  const lastDay = new Date(Date.UTC(targetYear, endMonth, 0)).getUTCDate();
  return `${String(targetYear).padStart(4, "0")}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

export function oracleWindowLabel(
  firstLocalDate: string,
  lastLocalDate: string,
  chapterLength: "monthly" | "quarterly",
): string {
  const key = firstLocalDate.slice(0, 7);
  const startIndex = Number.parseInt(firstLocalDate.slice(5, 7), 10) - 1;
  const endIndex = Number.parseInt(lastLocalDate.slice(5, 7), 10) - 1;
  const startsOnFirst = firstLocalDate.endsWith("-01");
  if (chapterLength === "monthly" && startsOnFirst && startIndex === endIndex) {
    return `${key} ${oracleFullMonths[startIndex] ?? ""}`;
  }
  const startShort = oracleShortMonths[startIndex] ?? "";
  const endShort = oracleShortMonths[endIndex] ?? "";
  if (
    chapterLength === "quarterly" &&
    startsOnFirst &&
    startIndex % 3 === 0 &&
    endIndex === startIndex + 2
  ) {
    return `${key} Q${String(startIndex / 3 + 1)} ${startShort} to ${endShort}`;
  }
  return `${key} ${startShort} to ${endShort}`;
}
