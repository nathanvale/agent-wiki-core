import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type {
  NoteSurface,
  ReadOptions,
  RecordListEntry,
} from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  appendToBrief,
  briefRefreshRecords,
  fieldAt,
  pushCalendarItems,
  runBriefRefreshInProcess,
  writeSecondPerson,
} from "./support/brief-refresh.ts";
import {
  createChapterApplyWiki,
  draftAuditClock,
} from "./support/chapter-apply.ts";
import { newStateHome, unfinishedCountIn } from "./support/ingestion-wiki.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

type ListWatch = {
  readonly reads: Map<string, number>;
  readonly signals: AbortSignal[];
  readonly abortedAtClose: (boolean | null)[];
  failingBirthdays: string | null;
  refuseAfterFirst: boolean;
  throwingPublish: boolean;
  laterListing: LaterListing | null;
};

type LaterListing = {
  readonly recordId: string;
  readonly placement: "refusal-before" | "refusal-after" | "listed-twice";
};

function newWatch(): ListWatch {
  return {
    reads: new Map(),
    signals: [],
    abortedAtClose: [],
    failingBirthdays: null,
    refuseAfterFirst: false,
    throwingPublish: false,
    laterListing: null,
  };
}

function* withLaterListing(
  entry: RecordListEntry,
  later: LaterListing | null,
): Generator<RecordListEntry> {
  if (
    later === null ||
    entry.kind !== "record" ||
    entry.recordId !== later.recordId
  ) {
    yield entry;
    return;
  }
  const refusal: RecordListEntry = {
    kind: "refused",
    recordId: entry.recordId,
    fault: {
      kind: "privacy-refused",
      repair: "Move the note out of the private folder.",
    },
  };
  const listing = {
    "refusal-before": [refusal, entry],
    "refusal-after": [entry, refusal],
    "listed-twice": [entry, entry],
  } satisfies Record<LaterListing["placement"], RecordListEntry[]>;
  yield* listing[later.placement];
}

async function* watchedList(
  inner: NoteSurface,
  options: ReadOptions | undefined,
  watch: ListWatch,
): AsyncGenerator<RecordListEntry> {
  const signal = options?.signal;
  if (signal !== undefined) watch.signals.push(signal);
  let listed = 0;
  try {
    for await (const entry of inner.list(options)) {
      if (watch.refuseAfterFirst && listed === 1) {
        yield {
          kind: "refused",
          recordId: null,
          fault: { kind: "unavailable", repair: "List the wiki again." },
        };
      }
      yield* withLaterListing(entry, watch.laterListing);
      listed += 1;
    }
  } finally {
    watch.abortedAtClose.push(signal === undefined ? null : signal.aborted);
  }
}

function watchedCli(stateHome: string, watch: ListWatch) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: {
      ...exampleDeclarationsOracle.sources,
      calendar: { channels: ["meeting"], scheduled: true as const },
    },
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(draftAuditClock),
      birthdays: (recordId) =>
        recordId === watch.failingBirthdays
          ? Promise.reject(new Error("The contacts reader is offline."))
          : Promise.resolve([]),
    },
    noteSurface: (args): NoteSurface => {
      const inner = obsidianNoteSurface(args);
      return {
        ...inner,
        list: (options) => watchedList(inner, options, watch),
        publish: (prepared, run) => {
          if (watch.throwingPublish) {
            throw new Error("The surface broke while publishing.");
          }
          return inner.publish(prepared, run);
        },
        read: (recordId, section, options) => {
          watch.reads.set(recordId, (watch.reads.get(recordId) ?? 0) + 1);
          return inner.read(recordId, section, options);
        },
      };
    },
  });
}

async function fourRecordWiki() {
  const stateHome = newStateHome();
  const wiki = createChapterApplyWiki();
  const paths = {
    ada: join(wiki, "wiki/people/ada-mercer.md"),
    bea: writeSecondPerson(wiki, "person_bea"),
    cy: writeSecondPerson(wiki, "person_cy"),
    dee: writeSecondPerson(wiki, "person_dee"),
  };
  const watch = newWatch();
  const cli = watchedCli(stateHome, watch);
  await pushCalendarItems(cli, wiki, [
    { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
    { id: "cal-3", record: "person_cy", occurred: "2026-05-22T09:00:00Z" },
    { id: "cal-4", record: "person_dee", occurred: "2026-05-23T09:00:00Z" },
  ]);
  const first = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
  expect(first.exitCode, first.envelope.message).toBe(0);
  return { stateHome, wiki, cli, watch, paths };
}

describe("brief refresh --all over four records", () => {
  test("one run writes the changed record, keeps the unchanged one, and refuses the hand-edited one and the one whose birthdays reader fails", async () => {
    const { wiki, cli, watch, paths } = await fourRecordWiki();
    appendToBrief(paths.ada, "> - Bring the seed tin.");
    await pushCalendarItems(cli, wiki, [
      { id: "cal-2", record: "person_bea", occurred: "2026-05-21T09:00:00Z" },
    ]);
    watch.failingBirthdays = "person_dee";
    const before = {
      ada: readFileSync(paths.ada),
      cy: readFileSync(paths.cy),
      dee: readFileSync(paths.dee),
    };
    watch.reads.clear();
    const outcome = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const data = briefRefreshRecords(outcome.envelope.result.data);
    const adaFinding = fieldAt(data["records"], [0, "finding"]);
    const deeFinding = fieldAt(data["records"], [3, "finding"]);
    expect(String(adaFinding)).toContain(
      "brief refresh --wiki <root> --record person_ada --rescue",
    );
    expect(String(deeFinding)).toContain("Birthdays reader threw.");
    expect(data["records"]).toEqual([
      { status: "refused", record: "person_ada", finding: adaFinding },
      {
        status: "written",
        record: "person_bea",
        headingsWritten: ["The story so far", "Coming up"],
      },
      { status: "unchanged", record: "person_cy" },
      { status: "refused", record: "person_dee", finding: deeFinding },
    ]);
    expect(Object.fromEntries(watch.reads)).toEqual({
      person_ada: 1,
      person_bea: 2,
      person_cy: 1,
      person_dee: 1,
    });
    expect(readFileSync(paths.ada)).toEqual(before.ada);
    expect(readFileSync(paths.cy)).toEqual(before.cy);
    expect(readFileSync(paths.dee)).toEqual(before.dee);
  });

  test.each([
    ["refusal-after", "Move the note out of the private folder."],
    ["refusal-before", "Move the note out of the private folder."],
    ["listed-twice", "shared by more than one filed record"],
  ] as const)(
    "a changed record the list also refuses (%s) is refused alone and its note is not written, as a single --record read would refuse it",
    async (placement, findingPart) => {
      const { wiki, cli, watch, paths } = await fourRecordWiki();
      await pushCalendarItems(cli, wiki, [
        { id: "cal-2", record: "person_bea", occurred: "2026-05-21T09:00:00Z" },
      ]);
      const beaBytes = readFileSync(paths.bea);
      watch.laterListing = { recordId: "person_bea", placement };
      const outcome = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
      expect(outcome.exitCode, outcome.envelope.message).toBe(0);
      const records = briefRefreshRecords(outcome.envelope.result.data)[
        "records"
      ];
      const beaFinding = fieldAt(records, [1, "finding"]);
      expect(String(beaFinding)).toContain(findingPart);
      expect(records).toEqual([
        { status: "unchanged", record: "person_ada" },
        { status: "refused", record: "person_bea", finding: beaFinding },
        { status: "unchanged", record: "person_cy" },
        { status: "unchanged", record: "person_dee" },
      ]);
      expect(readFileSync(paths.bea)).toEqual(beaBytes);
    },
  );

  test("the list signal is aborted once the run has read every record", async () => {
    const { wiki, cli, watch } = await fourRecordWiki();
    watch.signals.length = 0;
    watch.abortedAtClose.length = 0;
    const outcome = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(watch.abortedAtClose).toEqual([false]);
    expect(watch.signals.map((signal) => signal.aborted)).toEqual([true]);
  });

  test("a list refusal with no record ends the run early and aborts the list signal before the list closes", async () => {
    const { wiki, cli, watch } = await fourRecordWiki();
    const adaBytes = readFileSync(join(wiki, "wiki/people/ada-mercer.md"));
    watch.signals.length = 0;
    watch.abortedAtClose.length = 0;
    watch.refuseAfterFirst = true;
    const outcome = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
    expect(outcome.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNAVAILABLE",
    );
    expect(watch.abortedAtClose).toEqual([true]);
    expect(watch.signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(readFileSync(join(wiki, "wiki/people/ada-mercer.md"))).toEqual(
      adaBytes,
    );
  });

  test("an unexpected throw while one record is written leaves the run unconfirmed with an unfinished case, and the next run settles it", async () => {
    const { stateHome, wiki, cli, watch, paths } = await fourRecordWiki();
    await pushCalendarItems(cli, wiki, [
      { id: "cal-2", record: "person_bea", occurred: "2026-05-21T09:00:00Z" },
    ]);
    const beaBytes = readFileSync(paths.bea);
    watch.throwingPublish = true;
    const thrown = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(thrown.exitCode, thrown.envelope.message).not.toBe(0);
    expect(thrown.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(thrown.envelope.message).toContain("Repair: run state report");
    expect(readFileSync(paths.bea)).toEqual(beaBytes);
    expect(await unfinishedCountIn(stateHome)).toBe(1);
    watch.throwingPublish = false;
    const settled = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(settled.exitCode, settled.envelope.message).toBe(0);
    expect(
      briefRefreshRecords(settled.envelope.result.data)["records"],
    ).toEqual([
      { status: "unchanged", record: "person_ada" },
      {
        status: "written",
        record: "person_bea",
        headingsWritten: ["The story so far", "Coming up"],
      },
      { status: "unchanged", record: "person_cy" },
      { status: "unchanged", record: "person_dee" },
    ]);
    expect(await unfinishedCountIn(stateHome)).toBe(0);
  });
});
