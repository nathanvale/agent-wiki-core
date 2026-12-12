import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkInQuestions } from "../src/relationship/weekly-log/check-in/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(6);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixedClock = "2026-05-15T12:00:00Z";

function personNote(recordId: string, title: string): string {
  return `${[
    "---",
    "family: person",
    `title: ${title}`,
    `summary: ${title} note.`,
    "created: 2026-01-01",
    `record_id: ${recordId}`,
    "tags: [wiki/record]",
    "---",
    "",
    "## Relationship",
    "",
  ].join("\n")}\n`;
}

function mountedCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
}

function chatItem(id: string, record: string, occurred: string) {
  return {
    id,
    kind: "interaction",
    record,
    locator: `chat:${id}`,
    occurred,
    channel: "direct",
  };
}

function reflectionItem(
  id: string,
  record: string,
  occurred: string,
  text: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    kind: "own-words",
    record,
    locator: `reflection:${id}`,
    occurred,
    text,
    ...extra,
  };
}

describe("spec T ticket 3: weekly-log plan --check-in behavior and constraints", () => {
  test("lists seen records ordered most contact first, supports refersTo overlap, flips checkInDone, supports --week and --plain, and handles empty wiki", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/Ada.md": personNote("person_ada", "Ada"),
        "wiki/people/Ben.md": personNote("person_ben", "Ben"),
        "wiki/people/Cara.md": personNote("person_cara", "Cara"),
      },
    });
    const cli = mountedCli(stateHome);

    const emptyOutcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--check-in",
    ]);
    expect(emptyOutcome.kind).toBe("envelope");
    if (emptyOutcome.kind !== "envelope") return;
    expect(emptyOutcome.exitCode, emptyOutcome.envelope.message).toBe(0);
    expect(emptyOutcome.envelope.result.data).toEqual({
      week: "2026-W20",
      weekStart: "2026-05-11",
      weekEnd: "2026-05-17",
      seen: [],
      checkInDone: true,
    });
    expect(existsSync(join(stateHome, "fixture-wiki"))).toBe(false);

    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-01T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ada", "person_ben"],
      items: [
        chatItem("ben-1", "person_ben", "2026-05-12T10:00:00Z"),
        chatItem("ben-2", "person_ben", "2026-05-13T10:00:00Z"),
        chatItem("ada-1", "person_ada", "2026-05-14T10:00:00Z"),
        chatItem("ada-w19", "person_ada", "2026-05-06T10:00:00Z"),
      ],
    });
    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-05-01T00:00:00Z",
        through: "2026-05-25T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        reflectionItem(
          "ada-overlap",
          "person_ada",
          "2026-05-20T10:00:00Z",
          "Warm dinner across the weekend.",
          { refersTo: { from: "2026-05-10", through: "2026-05-12" } },
        ),
      ],
    });

    const openOutcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--check-in",
    ]);
    expect(openOutcome.kind).toBe("envelope");
    if (openOutcome.kind !== "envelope") return;
    const openData = readObject(
      openOutcome.envelope.result.data,
      "open",
      (r) => r,
    );
    expect(openData["checkInDone"]).toBe(false);
    expect(openData["seen"]).toEqual([
      {
        record: "person_ben",
        title: "Ben",
        contactCount: 2,
        rows: [],
        pendingSuggestions: [],
        dueNotes: [],
        asked: true,
        questions: [...checkInQuestions],
        captured: [],
      },
      {
        record: "person_ada",
        title: "Ada",
        contactCount: 1,
        rows: [],
        pendingSuggestions: [],
        dueNotes: [],
        asked: false,
        questions: [],
        captured: [
          {
            localDay: "2026-05-20",
            source: "reflection",
            kind: "own-words",
            locator: "reflection:ada-overlap",
            text: "Warm dinner across the weekend.",
          },
        ],
      },
    ]);

    const earlierWeek = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--check-in",
      "--week",
      "2026-W19",
    ]);
    expect(earlierWeek.kind).toBe("envelope");
    if (earlierWeek.kind !== "envelope") return;
    const earlierData = readObject(
      earlierWeek.envelope.result.data,
      "w19",
      (r) => r,
    );
    expect(earlierData["week"]).toBe("2026-W19");
    expect(
      Array.isArray(earlierData["seen"]) ? earlierData["seen"].length : -1,
    ).toBe(1);

    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-05-11T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ben"],
      items: [
        reflectionItem(
          "ben-nothing",
          "person_ben",
          "2026-05-15T11:00:00Z",
          "Nothing to add",
        ),
      ],
    });
    const doneOutcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--check-in",
    ]);
    expect(doneOutcome.kind).toBe("envelope");
    if (doneOutcome.kind !== "envelope") return;
    expect(
      readObject(doneOutcome.envelope.result.data, "done", (r) => r)[
        "checkInDone"
      ],
    ).toBe(true);

    const realPlain = spawnCliPlain(
      consumerCliPath,
      ["weekly-log", "plan", "--wiki", wiki, "--check-in"],
      {
        timeoutMilliseconds: realProcessTimeout,
        extraEnv: {
          XDG_STATE_HOME: stateHome,
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_CLOCK: fixedClock,
        },
      },
    );
    expect(realPlain.exitCode, realPlain.stderr).toBe(0);
    expect(realPlain.stdout).toContain(
      "Weekly check-in 2026-W20 (2026-05-11 to 2026-05-17): 2 records seen (done).",
    );
    expect(realPlain.stdout).toContain("Ben (person_ben, 2 contact items).");
    expect(realPlain.stdout).toContain("Ada (person_ada, 1 contact item).");
  });

  test("enforces the kernel option constraints, refuses missing mode, and records constraints in recorded-surface.json", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: { "wiki/people/Ada.md": personNote("person_ada", "Ada") },
    });
    const cli = mountedCli(stateHome);

    const exclusive = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--check-in",
    ]);
    expect(exclusive.kind === "envelope" ? exclusive.exitCode : -1).toBe(2);

    const weekAlone = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--week",
      "2026-W20",
    ]);
    expect(weekAlone.kind === "envelope" ? weekAlone.exitCode : -1).toBe(2);

    const draftAlone = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--draft",
      "draft.tsv",
    ]);
    expect(draftAlone.kind === "envelope" ? draftAlone.exitCode : -1).toBe(2);

    const neither = await cli.inProcess(["weekly-log", "plan", "--wiki", wiki]);
    expect(neither.kind).toBe("envelope");
    if (neither.kind !== "envelope") return;
    expect(neither.exitCode, neither.envelope.message).toBe(3);
    expect(neither.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");

    const surface: unknown = JSON.parse(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
    );
    const fixtureDiscovery = readObject(
      readObject(surface, "surface", (r) => r)["fixtureDiscovery"],
      "fd",
      (r) => r,
    );
    const commands = readObject(
      readObject(fixtureDiscovery["result"], "res", (r) => r)["data"],
      "data",
      (r) => r,
    )["commands"];
    const entry: unknown = Array.isArray(commands)
      ? commands.find(
          (item) =>
            readObject(
              readObject(item, "item", (r) => r)["command"],
              "cmd",
              (r) => r,
            )["commandIdentity"] === "fixture-wiki.weekly-log.plan",
        )
      : undefined;
    expect(
      readObject(
        readObject(entry, "entry", (r) => r)["input"],
        "input",
        (r) => r,
      )["constraints"],
    ).toEqual([
      { kind: "exclusive", members: ["--record", "--check-in"] },
      { kind: "requires", ifPresent: "--week", thenPresent: "--check-in" },
      { kind: "requires", ifPresent: "--draft", thenPresent: "--record" },
      { kind: "requires", ifPresent: "--unattended", thenPresent: "--draft" },
    ]);
  });
});
