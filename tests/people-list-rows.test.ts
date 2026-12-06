import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import { resolveItemSubjects } from "../src/shared/item-store/item-subject.ts";
import { readPeopleList } from "../src/shared/item-store/people-list.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runChapterPlanInProcess } from "./support/chapter-plan.ts";
import {
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index),
);
const derivedKey = partyKey({
  kind: "phone",
  handle: "+61 491 570 156",
  defaultCallingCode: "+61",
  secret: fixedSecret,
});
if (!derivedKey.ok) {
  throw new Error("Expected valid fictional party key.");
}
const partyA = derivedKey.key;

const fixedPushClock = () => new Date(`${fixedTestDay}T10:00:00Z`);
const fixedPlanClock = () => new Date(`${fixedTestDay}T12:00:00Z`);

const changeInstant = "2025-11-15T00:00:00Z";

describe("spec H check 5: dated people list rows move items and clip coverage at a change date", () => {
  test(
    "items before the change date resolve to the first record, items on or after resolve to the second, and coverage clips at the change date",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
          "wiki/people/grace-example.md": personNote(
            "person_grace_example",
            "Grace Example",
          ),
        },
      });
      const batch = {
        version: 1,
        source: "chat",
        window: {
          from: "2025-10-01T00:00:00+01:00",
          through: "2026-01-01T00:00:00Z",
        },
        records: [],
        parties: [partyA],
        items: [
          {
            id: "dated-before-1",
            kind: "interaction",
            party: partyA,
            locator: "chat:dated-before-1",
            occurred: "2025-10-10T09:00:00Z",
            channel: "direct",
          },
          {
            id: "dated-exact-2",
            kind: "interaction",
            party: partyA,
            locator: "chat:dated-exact-2",
            occurred: changeInstant,
            channel: "direct",
          },
          {
            id: "dated-after-3",
            kind: "interaction",
            party: partyA,
            locator: "chat:dated-after-3",
            occurred: "2025-12-05T09:00:00Z",
            channel: "direct",
          },
        ],
      };

      const pushed = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch),
        { ingestionClock: fixedPushClock },
      );
      expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

      writeFileSync(
        join(wiki, "people-list.json"),
        JSON.stringify({
          version: 1,
          rows: [
            {
              party: partyA,
              record: "person_ada_example",
              through: changeInstant,
            },
            {
              party: partyA,
              record: "person_grace_example",
              from: changeInstant,
            },
          ],
        }),
      );

      const planCli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          clock: fixedPlanClock,
        },
      });

      const adaPlan = await runChapterPlanInProcess(
        planCli,
        wiki,
        "person_ada_example",
      );
      expect(adaPlan).toMatchObject({
        items: [{ locator: "chat:dated-before-1" }],
        coverageGaps: [
          {
            source: "chat",
            firstLocalDate: "2025-11-15",
            lastLocalDate: "2025-12-31",
          },
          {
            source: "mail",
            firstLocalDate: "2025-10-01",
            lastLocalDate: "2025-12-31",
          },
        ],
      });

      const gracePlan = await runChapterPlanInProcess(
        planCli,
        wiki,
        "person_grace_example",
      );
      expect(gracePlan).toMatchObject({
        items: [
          { locator: "chat:dated-exact-2" },
          { locator: "chat:dated-after-3" },
        ],
        coverageGaps: [
          {
            source: "chat",
            firstLocalDate: "2025-10-01",
            lastLocalDate: "2025-11-14",
          },
          {
            source: "mail",
            firstLocalDate: "2025-10-01",
            lastLocalDate: "2025-12-31",
          },
        ],
      });

      const extraEnv = {
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: `${fixedTestDay}T12:00:00Z`,
      };
      const adaRun = runFixtureProcess(
        stateHome,
        [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_ada_example",
          "--json",
        ],
        { extraEnv },
      );
      expect(adaRun.exitCode).toBe(0);
      const adaEnvelope = parseProcessEnvelope(adaRun);
      const adaResult = readObject(
        adaEnvelope["result"],
        "ada.result",
        (record) => record,
      );
      expect(adaResult["data"]).toMatchObject({
        items: [{ locator: "chat:dated-before-1" }],
      });

      const graceRun = runFixtureProcess(
        stateHome,
        [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_grace_example",
          "--json",
        ],
        { extraEnv },
      );
      expect(graceRun.exitCode).toBe(0);
      const graceEnvelope = parseProcessEnvelope(graceRun);
      const graceResult = readObject(
        graceEnvelope["result"],
        "grace.result",
        (record) => record,
      );
      expect(graceResult["data"]).toMatchObject({
        items: [
          { locator: "chat:dated-exact-2" },
          { locator: "chat:dated-after-3" },
        ],
      });
    },
    testTimeoutForCommands(2),
  );

  test("generated class of half-open interval pairs distinguishes touching rows from overlapping rows and routes every event time", () => {
    const instants = [
      "2025-10-01T00:00:00Z",
      "2025-11-01T00:00:00Z",
      "2025-12-01T00:00:00Z",
      "2026-01-01T00:00:00Z",
    ] as const;
    type IntervalSpec = {
      readonly from: string | null;
      readonly through: string | null;
      readonly fromMs: number;
      readonly throughMs: number;
    };
    const intervals: IntervalSpec[] = [
      {
        from: null,
        through: null,
        fromMs: Number.NEGATIVE_INFINITY,
        throughMs: Number.POSITIVE_INFINITY,
      },
    ];
    for (const instant of instants) {
      const ms = Date.parse(instant);
      intervals.push(
        {
          from: null,
          through: instant,
          fromMs: Number.NEGATIVE_INFINITY,
          throughMs: ms,
        },
        {
          from: instant,
          through: null,
          fromMs: ms,
          throughMs: Number.POSITIVE_INFINITY,
        },
      );
    }
    for (let leftIndex = 0; leftIndex < instants.length; leftIndex += 1) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < instants.length;
        rightIndex += 1
      ) {
        const from = instants[leftIndex];
        const through = instants[rightIndex];
        if (from === undefined || through === undefined) continue;
        intervals.push({
          from,
          through,
          fromMs: Date.parse(from),
          throughMs: Date.parse(through),
        });
      }
    }

    const wiki = ingestionWiki();
    const peopleListPath = join(wiki, "people-list.json");
    const probeTimes = [
      Date.parse("2025-09-15T00:00:00Z"),
      Date.parse("2025-10-01T00:00:00Z"),
      Date.parse("2025-10-15T00:00:00Z"),
      Date.parse("2025-11-01T00:00:00Z"),
      Date.parse("2025-11-15T00:00:00Z"),
      Date.parse("2025-12-01T00:00:00Z"),
      Date.parse("2025-12-15T00:00:00Z"),
      Date.parse("2026-01-01T00:00:00Z"),
      Date.parse("2026-01-15T00:00:00Z"),
    ];

    for (const first of intervals) {
      for (const second of intervals) {
        const expectedOverlap =
          first.fromMs < second.throughMs && second.fromMs < first.throughMs;
        writeFileSync(
          peopleListPath,
          JSON.stringify({
            version: 1,
            rows: [
              {
                party: partyA,
                record: "person_ada_example",
                ...(first.from === null ? {} : { from: first.from }),
                ...(first.through === null ? {} : { through: first.through }),
              },
              {
                party: partyA,
                record: "person_grace_example",
                ...(second.from === null ? {} : { from: second.from }),
                ...(second.through === null ? {} : { through: second.through }),
              },
            ],
          }),
        );
        const outcome = readPeopleList(wiki);
        expect(outcome.ok).toBe(!expectedOverlap);
        if (!outcome.ok) {
          expect(outcome.findings).toEqual([
            { position: "rows.1", kind: "overlap" },
          ]);
          continue;
        }
        const resolved = resolveItemSubjects(
          probeTimes.map((occurredMilliseconds) => ({
            subject: { kind: "party", party: partyA } as const,
            occurredMilliseconds,
          })),
          outcome.rows,
        );
        for (const entry of resolved) {
          const t = entry.item.occurredMilliseconds;
          const inFirst = first.fromMs <= t && t < first.throughMs;
          const inSecond = second.fromMs <= t && t < second.throughMs;
          const expectedRecord = inFirst
            ? "person_ada_example"
            : inSecond
              ? "person_grace_example"
              : null;
          if (expectedRecord === null) {
            expect(entry.resolution).toEqual({
              kind: "unlinked",
              party: partyA,
            });
          } else {
            expect(entry.resolution).toEqual({
              kind: "linked",
              party: partyA,
              record: expectedRecord,
            });
          }
        }
      }
    }
  });
});
