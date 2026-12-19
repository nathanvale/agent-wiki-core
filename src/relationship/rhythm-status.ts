import { z } from "zod";
import type {
  FamilyFindingsRead,
  FamilyStoreUse,
} from "../family/check-read/rules.ts";
import type { StateReportRead } from "../ingestion/state-report/rules.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import { wikiInput, wikiReadCommand } from "../shared/wiki-command.ts";
import { readWikiFilesOnce } from "../shared/wiki-read.ts";
import { readRhythmStatus } from "./rhythm-status/read.ts";
import type { RhythmRecordsAnswer, RhythmRun } from "./rhythm-status/read.ts";
import { rhythmPlainLines } from "./rhythm-status/rules.ts";

const plainDataShape = z.object({
  today: z.array(z.object({ title: z.string() })).nullable(),
  briefs: z.object({ rebuiltToday: z.number() }).nullable(),
  uncited: z.array(z.object({ count: z.number() })).nullable(),
  problems: z.array(z.object({ line: z.string() })),
});

function plainLinesOf(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const parsed = plainDataShape.safeParse(envelope.result.data);
  if (!parsed.success) return [];
  return rhythmPlainLines(parsed.data);
}

export function rhythmStatusFor<const Cli extends string>(
  cli: Cli,
  options: {
    readonly environment: Readonly<Record<string, string | undefined>>;
    readonly suite?: SuiteFolder;
    readonly calendar: Parameters<typeof readRhythmStatus>[0]["calendar"];
    readonly readStateReport: () => Promise<StateReportRead>;
    readonly readRecords: (
      wikiRoot: string,
      run: RhythmRun,
    ) => Promise<RhythmRecordsAnswer>;
    readonly readFamilyFindings: (
      wikiRoot: string,
      storeUse: FamilyStoreUse,
    ) => Promise<FamilyFindingsRead>;
  },
) {
  return wikiReadCommand(
    {
      identity: `${cli}.rhythm.status`,
      route: ["rhythm", "status"],
      summary:
        "Read what each rhythm owes today: today's records, briefs rebuilt and out of date, uncited items, the weekly check-in, chapters to close, what needs the owner and every rhythm problem, ending in the morning line, without changing anything.",
      group: "Rhythms",
      plain: plainLinesOf,
    },
    wikiInput,
    async (wikiRoot) => {
      const read = await readWikiFilesOnce(() =>
        readRhythmStatus({
          cli,
          wikiRoot,
          environment: options.environment,
          ...(options.suite === undefined ? {} : { suite: options.suite }),
          calendar: options.calendar,
          readStateReport: options.readStateReport,
          readRecords: (run) => options.readRecords(wikiRoot, run),
          readFamilyFindings: (storeUse) =>
            options.readFamilyFindings(wikiRoot, storeUse),
        }),
      );
      return read.kind === "refused"
        ? read
        : { message: read.message, data: read.data };
    },
  );
}
