import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contractFor, runInProcess } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiCoreCauses,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import type { WikiCoreOptions } from "agent-wiki-core/commands";
import type { WikiWriteSeam } from "../../src/shared/wiki-write.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { collectFilesRecursively } from "./files.ts";
import { newStateHome } from "./ingestion-wiki.ts";
import {
  parseJsonRecord,
  readNullableRecord,
  readObject,
  readRecordArray,
  readString,
} from "./json.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./seal-check.ts";
import { root, spawnCoreCliJson } from "./wiki.ts";

const fixedCreateClock = (): Date => new Date(`${fixedTestDay}T12:00:00Z`);

function nextSeeded(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1664525) + 1013904223) >>> 0;
  return state.value;
}

const titleWords = [
  "Garden",
  "Shed",
  "Cafe",
  "Café",
  "2026",
  "Plan",
  "River",
  "Survey",
  "Note",
  "Engine",
  "Bridge",
  "Atlas",
  "Jean-Luc",
] as const;

const titleJoiners = [" ", "-", " - ", ": ", " & ", " / ", "'s "] as const;

export function generatedTitles(count: number): readonly string[] {
  const state = { value: 248_001 };
  const titles: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const first = titleWords[nextSeeded(state) % titleWords.length] ?? "Note";
    const second =
      titleWords[nextSeeded(state) % titleWords.length] ?? "Record";
    const joiner = titleJoiners[nextSeeded(state) % titleJoiners.length] ?? " ";
    titles.push(`${first}${joiner}${second} ${String(index + 1)}`);
  }
  return titles;
}

export function noteCreateArgs(
  wiki: string,
  family: string,
  title: string,
): readonly string[] {
  return [
    "note",
    "create",
    "--wiki",
    wiki,
    "--family",
    family,
    "--title",
    title,
  ];
}

export function noteFileArgs(
  wiki: string,
  record: string,
  family: string,
  variant?: string,
): readonly string[] {
  return [
    "note",
    "file",
    "--wiki",
    wiki,
    "--record",
    record,
    "--family",
    family,
    ...(variant === undefined ? [] : ["--variant", variant]),
  ];
}

export const createWikiTable = {
  baseTag: "example-wiki",
  discoveryTags: ["operations", "people"],
  tagLimit: 2,
  summaryRequired: true,
  summaryMaxLength: 200,
  createdRequired: true,
  noteNames: "title",
  uniqueNoteNames: true,
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed" },
        { name: "updated", value: '"{{date}}"' },
      ],
      headings: [
        { name: "Purpose", hint: "Why this project matters.", optional: true },
        { name: "Notes", optional: true },
      ],
    },
    {
      family: "person",
      folder: "wiki/people/",
      recordIdRequired: true,
      familyFields: [
        { name: "status", value: "active", valueType: "text", required: true },
        { name: "updated", value: '"{{date}}"', valueType: "date" },
      ],
      headings: [
        { name: "Relationship", optional: true },
        { name: "My notes", optional: true },
      ],
    },
    {
      family: "study",
      folder: "wiki/studies/",
      noteNames: "dated-title",
      familyFields: [{ name: "status", value: "seed" }],
      headings: [
        { name: "Summary", hint: "Short overview.", optional: true },
        { name: "Notes", optional: true, afterVariants: true },
      ],
      variants: [
        {
          name: "field",
          headings: [{ name: "Site", hint: "Where observations happened." }],
        },
        {
          name: "desk",
          headings: [{ name: "References", hint: "Primary sources read." }],
        },
      ],
    },
  ],
};

export const authoringWikiTable = {
  baseTag: "example-wiki",
  discoveryTags: ["operations", "research"],
  tagLimit: 2,
  summaryRequired: true,
  summaryMaxLength: 200,
  createdRequired: true,
  noteNames: "title",
  uniqueNoteNames: true,
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed" },
        { name: "updated", value: '"{{date}}"' },
      ],
      headings: [
        {
          name: "Purpose",
          hint: "Why {{title}} matters on {{date}}.",
          optional: false,
        },
        { name: "Scope", optional: false },
        { name: "Close", hint: "Record the closing outcome.", optional: true },
        { name: "Open questions", optional: true },
      ],
    },
    {
      family: "study",
      folder: "wiki/studies/",
      noteNames: "dated-title",
      familyFields: [{ name: "status", value: "seed" }],
      headings: [
        { name: "Summary", hint: "Short overview.", optional: false },
        { name: "Appendix", hint: "Extra notes.", optional: true },
        {
          name: "Sources",
          hint: "List primary sources.",
          optional: false,
          afterVariants: true,
        },
        {
          name: "Notes",
          hint: "Optional scratchpad.",
          optional: true,
          afterVariants: true,
        },
      ],
      variants: [
        {
          name: "field",
          headings: [
            { name: "Site", hint: "Where observations happened." },
            { name: "Weather" },
          ],
        },
        {
          name: "desk",
          headings: [{ name: "References", hint: "Primary sources read." }],
        },
      ],
    },
  ],
};

export function snapshotWikiFiles(
  wikiRoot: string,
): Readonly<Record<string, string>> {
  const entries = collectFilesRecursively(wikiRoot).toSorted();
  const snapshot: Record<string, string> = {};
  for (const relativePath of entries) {
    snapshot[relativePath] = readFileSync(join(wikiRoot, relativePath), "utf8");
  }
  return snapshot;
}

export function createNoteCli(
  stateHome = newStateHome(),
  familyClock: () => Date = fixedCreateClock,
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    familyClock,
  });
}

const unconfirmedReadBack = (): Promise<boolean> => Promise.resolve(false);

export function unconfirmedNoteCli(
  stateHome: string,
  options?: { readonly unknownScope?: boolean },
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    familyClock: fixedCreateClock,
    stateHandle: (state) => ({
      ...state,
      transaction: (context, declaration, work) => {
        const activeDeclaration =
          options?.unknownScope === true
            ? {
                ...declaration,
                scope: { unknown: true as const },
                supersedeUnresolved: false,
              }
            : declaration;
        return state.transaction(
          context,
          activeDeclaration,
          (transaction, published) =>
            work(
              {
                ...transaction,
                record: (effect, operation) =>
                  transaction.record(effect, operation, unconfirmedReadBack),
              },
              published,
            ),
        );
      },
    }),
  });
}

export async function readUnfinishedCases(
  cli: ReturnType<typeof createNoteCli>,
): Promise<readonly string[]> {
  const reportRun = await cli.inProcess(["state", "report"]);
  expect(reportRun.kind).toBe("envelope");
  if (reportRun.kind !== "envelope") return [];
  expect(reportRun.exitCode, reportRun.envelope.message).toBe(0);
  const data = readObject(
    reportRun.envelope.result.data,
    "state report data",
    (record) => record,
  );
  return readRecordArray(
    data["unfinished"],
    "unfinished cases",
    (entry, path) =>
      readString(entry["commandIdentity"], `${path}.commandIdentity`),
  );
}

export async function expectCleanNoteCheck(
  cli: ReturnType<typeof createNoteCli>,
  wikiRoot: string,
) {
  const noteRun = await cli.inProcess(["note", "check", "--wiki", wikiRoot]);
  expect(noteRun.kind).toBe("envelope");
  if (noteRun.kind !== "envelope") return;
  expect(noteRun.exitCode, noteRun.envelope.message).toBe(0);
  expect(noteRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
}

export async function expectCleanWikiChecks(
  cli: ReturnType<typeof createNoteCli>,
  wikiRoot: string,
) {
  const familyRun = await cli.inProcess([
    "family",
    "check",
    "--wiki",
    wikiRoot,
  ]);
  expect(familyRun.kind).toBe("envelope");
  if (familyRun.kind !== "envelope") return;
  expect(familyRun.exitCode, familyRun.envelope.message).toBe(0);
  expect(readFamilyCheckFindings(familyRun.envelope.result.data)).toEqual([]);

  await expectCleanNoteCheck(cli, wikiRoot);
}

export function runNoteFileWithSeam(input: {
  readonly stateHome: string;
  readonly argv: readonly string[];
  readonly fileSeam: WikiWriteSeam;
  readonly day?: string;
  readonly calendar?: WikiCoreOptions["calendar"];
}) {
  const environment = { XDG_STATE_HOME: input.stateHome };
  const folders = wikiStateFolders("fixture-wiki", environment);
  const state = stateAddon({
    root: folders.state,
    report: stateReportIdentity("fixture-wiki"),
  });
  const commands = wikiCoreFor("fixture-wiki", {
    repoRoot: root,
    environment,
    state,
    ...(input.calendar === undefined
      ? {
          family: {
            clock: () => new Date(`${input.day ?? fixedTestDay}T12:00:00Z`),
          },
        }
      : { calendar: input.calendar }),
    noteFileFileSeam: input.fileSeam,
  });
  const contract = contractFor({
    cli: "fixture-wiki",
    commands,
    causes: wikiCoreCauses,
    installedAddons: ["programs", "diagnostics", "state"],
    state: state.descriptor,
  });
  return runInProcess(contract, {
    addons: {
      programs: programsAddon(),
      diagnostics: diagnosticsAddon({
        cli: "fixture-wiki",
        environment,
        argv: input.argv,
      }),
    },
    emergencyRecord: state.emergencyRecord,
  })(input.argv);
}

export function readProcessEnvelope(stdout: string): {
  readonly causeCode: string;
  readonly message: string;
  readonly data: Record<string, unknown> | null;
} {
  const envelope = parseJsonRecord(stdout, "envelope");
  const result = readObject(
    envelope["result"],
    "envelope.result",
    (record, recordPath) => ({
      causeCode: readString(record["causeCode"], `${recordPath}.causeCode`),
      data: readNullableRecord(record["data"], `${recordPath}.data`),
    }),
  );
  return {
    causeCode: result.causeCode,
    message: readString(envelope["message"], "envelope.message"),
    data: result.data,
  };
}

export function readProcessUnfinishedCases(
  stateHome: string,
): readonly string[] {
  const report = spawnCoreCliJson(["state", "report"], {
    extraEnv: { XDG_STATE_HOME: stateHome },
  });
  expect(report.exitCode, `${report.stderr}${report.stdout}`).toBe(0);
  const parsed = readProcessEnvelope(report.stdout);
  expect(parsed.data).not.toBeNull();
  return parsed.data === null
    ? []
    : readRecordArray(
        parsed.data["unfinished"],
        "report.data.unfinished",
        (entry, entryPath) =>
          readString(entry["operationId"], `${entryPath}.operationId`),
      );
}

export function assertNoTempFiles(wiki: string): void {
  const tempFiles = Object.keys(snapshotWikiFiles(wiki)).filter((path) =>
    path.endsWith(".tmp"),
  );
  expect(tempFiles).toEqual([]);
}
