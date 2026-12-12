import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity, wikiCoreFor } from "agent-wiki-core/commands";
import {
  buildCaptureLocator,
  captureIdFor,
  parseRefersToOption,
} from "../src/relationship/reflection/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
} from "./support/chapter-apply.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import {
  newStateHome,
  parseProcessEnvelope,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  readList,
  readNumber,
  readRecord,
  readString,
} from "./support/json.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
  relationshipPersonNote,
} from "./support/relationship.ts";
import {
  readStoredRevisions,
  reflectionAddArgs,
  writeTextFile,
} from "./support/reflection-add.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

const uuidV8Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function independentCaptureId(input: {
  readonly recordId: string;
  readonly text: string;
  readonly refersTo: string | null;
  readonly today: string;
}): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        "agent-wiki-core:reflection-capture:v1",
        input.recordId,
        input.text,
        input.refersTo,
        input.today,
      ]),
      "utf8",
    )
    .digest();
  const bytes = Uint8Array.from(digest.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function ingestionOptionWithState() {
  return {
    ...exampleDeclarationsOracle,
    state: stateAddon({
      root: newStateHome(),
      report: stateReportIdentity("example-wiki"),
    }),
  };
}

describe("reflectionKind startup validation and mounting", () => {
  test("wikiCoreFor rejects missing, undeclared, non-text, and bad-shape reflectionKind each failing alone", () => {
    const base = {
      repoRoot: root,
      environment: {},
      ingestion: ingestionOptionWithState(),
    };
    const cases = [
      {
        settings: {
          ...defaultRelationshipSettings,
          timeZone: "Europe/Lisbon",
          reflectionSource: "reflection",
        },
        pattern: /reflectionKind is required.*Repair:/is,
      },
      {
        settings: {
          ...defaultCombinedRelationshipSettings,
          reflectionKind: "not-declared",
        },
        pattern: /reflectionKind "not-declared" is not declared.*Repair:/is,
      },
      {
        settings: {
          ...defaultCombinedRelationshipSettings,
          reflectionKind: "interaction",
        },
        pattern: /reflectionKind "interaction" disallows text.*Repair:/is,
      },
      {
        settings: {
          ...defaultCombinedRelationshipSettings,
          reflectionKind: "OwnWords",
        },
        pattern: /reflectionKind is outside the name shape.*Repair:/is,
      },
    ] as const;

    for (const entry of cases) {
      expect(() =>
        wikiCoreFor("example-wiki", {
          ...base,
          relationship: entry.settings,
        }),
      ).toThrow(entry.pattern);
    }
  });

  test("wikiCoreFor rejects reflectionKind when its kind declares consent required", () => {
    const ingestion = {
      ...ingestionOptionWithState(),
      kinds: {
        ...exampleDeclarationsOracle.kinds,
        "consented-words": {
          text: { maxCharacters: 2000 },
          consent: "required" as const,
        },
      },
    };
    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        ingestion,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          reflectionKind: "consented-words",
        },
      }),
    ).toThrow(
      /reflectionKind "consented-words".*consent.*Repair:.*select or declare a text-enabled item kind that does not require item consent/is,
    );
  });

  test("single-option CLIs omit reflection add, while combined CLI mounts it and recorded-surface lists it", () => {
    const ingestionOnly = wikiCoreFor("example-wiki", {
      repoRoot: root,
      environment: {},
      ingestion: ingestionOptionWithState(),
    });
    const relationshipOnly = wikiCoreFor("example-wiki", {
      repoRoot: root,
      environment: {},
      relationship: defaultRelationshipSettings,
    });
    const combined = wikiCoreFor("example-wiki", {
      repoRoot: root,
      environment: {},
      ingestion: ingestionOptionWithState(),
      relationship: defaultCombinedRelationshipSettings,
    });

    expect(
      new Set<string>(ingestionOnly.map((entry) => entry.commandIdentity)).has(
        "example-wiki.reflection.add",
      ),
    ).toBe(false);
    expect(
      new Set<string>(
        relationshipOnly.map((entry) => entry.commandIdentity),
      ).has("example-wiki.reflection.add"),
    ).toBe(false);
    expect(
      new Set<string>(combined.map((entry) => entry.commandIdentity)).has(
        "example-wiki.reflection.add",
      ),
    ).toBe(true);

    const surface = readRecord(
      JSON.parse(readFileSync(join(root, "recorded-surface.json"), "utf8")),
      "recorded-surface.json",
    );
    const fixtureDiscovery = readRecord(
      surface["fixtureDiscovery"],
      "fixtureDiscovery",
    );
    const data = readRecord(
      readRecord(fixtureDiscovery["result"], "result")["data"],
      "data",
    );
    const commands = readList(data["commands"], "commands");
    const reflectionAdd = commands.find((entry) => {
      if (typeof entry !== "object" || entry === null) return false;
      const commandObj: unknown = Reflect.get(entry, "command");
      return (
        typeof commandObj === "object" &&
        commandObj !== null &&
        Reflect.get(commandObj, "commandIdentity") ===
          "fixture-wiki.reflection.add"
      );
    });
    expect(reflectionAdd).toBeDefined();
    const stations = readList(
      readRecord(reflectionAdd, "reflectionAdd")["stations"],
      "stations",
    );
    expect(stations.length).toBeGreaterThanOrEqual(8);
  });
});

function assertGeneratedCaptureTuple(tuple: {
  readonly recordId: string;
  readonly text: string;
  readonly day: string;
  readonly rawSpan: string | undefined;
}): string {
  const parsedToday = parseRefersToOption(tuple.day);
  if (!parsedToday.ok) throw new Error("unexpected day parse failure");
  const parsedSpan =
    tuple.rawSpan === undefined
      ? undefined
      : parseRefersToOption(tuple.rawSpan);
  const refersTo =
    parsedSpan !== undefined && parsedSpan.ok ? parsedSpan.span : undefined;
  const id = captureIdFor({
    recordId: tuple.recordId,
    trimmedText: tuple.text,
    refersTo,
    todayLocalDate: parsedToday.span.from,
  });
  const oracle = independentCaptureId({
    recordId: tuple.recordId,
    text: tuple.text,
    refersTo:
      refersTo === undefined ? null : `${refersTo.from}..${refersTo.through}`,
    today: tuple.day,
  });
  expect<string>(id).toBe(oracle);
  expect(id).toMatch(uuidV8Pattern);
  expect(
    buildCaptureLocator({
      reflectionSource: "reflection",
      sourceDeclaration: { channels: [] },
      captureId: id,
    }),
  ).toBe(`reflection:${id}`);
  expect(
    buildCaptureLocator({
      reflectionSource: "reflection",
      sourceDeclaration: {
        channels: [],
        locator: { identity: "content", versions: [1, 3] },
      },
      captureId: id,
    }),
  ).toBe(`reflection:v3.r${id.replaceAll("-", "")}`);
  return id;
}

describe("property-style CaptureId and locator rules", () => {
  test("generated tuples produce deterministic RFC 9562 UUID v8 CaptureIds sensitive to every input field", () => {
    const records = ["person_ada", "research_topic_alpha"] as const;
    const texts = [
      "Short thought.",
      "Line one\nLine two with emoji 🌿",
    ] as const;
    const days = ["2026-05-01", "2026-05-02"] as const;
    const spans = [undefined, "2026-04-20", "2026-04-20..2026-04-27"] as const;
    const tuples = records.flatMap((recordId) =>
      texts.flatMap((text) =>
        days.flatMap((day) =>
          spans.map((rawSpan) => ({ recordId, text, day, rawSpan })),
        ),
      ),
    );
    const seen = new Set(tuples.map(assertGeneratedCaptureTuple));
    expect(seen.size).toBe(tuples.length);
  });
});

describe("reflection add happy path, locator schemes, and chapter plan integration", () => {
  test("real CLI captures on first run with no prior store, returns one-line plain output, and handles 23:59:59.999Z rollover", () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: relationshipPersonNote({ recordId: "person_ada" }),
    });
    const textFile = writeTextFile(
      testFolder("reflection-text-"),
      "note.txt",
      "  Steady conversation after the walk.  \n",
    );

    const plainRun = runFixtureProcess(
      stateHome,
      [
        "reflection",
        "add",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--text-file",
        textFile,
      ],
      {
        extraEnv: {
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "UTC",
          FIXTURE_WIKI_CLOCK: "2026-05-01T23:59:59.999Z",
        },
      },
    );
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toBe(
      "Captured for Ada Mercer, about 2026-05-01.\n",
    );

    const jsonRun = runFixtureProcess(
      stateHome,
      [
        "reflection",
        "add",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--text-file",
        textFile,
        "--json",
      ],
      {
        extraEnv: {
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "UTC",
          FIXTURE_WIKI_CLOCK: "2026-05-01T23:59:59.999Z",
        },
      },
    );
    expect(jsonRun.exitCode, `${jsonRun.stderr}${jsonRun.stdout}`).toBe(0);
    const envelope = parseProcessEnvelope(jsonRun);
    const result = readRecord(envelope["result"], "result");
    const data = readRecord(result["data"], "data");
    const windowObj = readRecord(data["window"], "window");
    const effects = readRecord(result["effects"], "effects");
    expect(readList(effects["completed"], "completed")).toContain(
      "item-store.write",
    );
    expect(readString(windowObj["from"], "from")).toBe(
      "2026-05-01T23:59:59.999Z",
    );
    expect(readString(windowObj["through"], "through")).toBe(
      "2026-05-02T00:00:00Z",
    );
    expect(readNumber(data["unchanged"], "unchanged")).toBe(1);
    expect(readNumber(data["added"], "added")).toBe(0);

    const rows = readStoredRevisions(storePathIn(stateHome));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toBe("Steady conversation after the walk.");
    expect(rows[0]?.locator).toBe(readString(data["locator"], "locator"));
  });

  test("locator scheme emits <source>:v<N>.r<32 hex> and --refers-to marks remembered later in chapter plan", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ lastChapter: "2026-03" }).replace(
        "family: person\n",
        'family: person\ntitle: "Ada Mercer"\n',
      ),
    });
    const textFile = writeTextFile(
      testFolder("reflection-scheme-"),
      "remembered.txt",
      "Remembering our April hike.",
    );
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: {
        ...exampleDeclarationsOracle.sources,
        reflection: {
          channels: [],
          locator: { identity: "content", versions: [1, 2] },
        },
      },
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-05-10T12:00:00Z"),
      },
      relationship: {
        ...defaultCombinedRelationshipSettings,
        timeZone: "UTC",
        chapterLength: "monthly",
      },
    });

    const singleDay = await cli.inProcess(
      reflectionAddArgs(wiki, textFile, { refersTo: "2025-11-12" }),
    );
    expect(singleDay.kind).toBe("envelope");
    if (singleDay.kind !== "envelope") return;
    expect(singleDay.envelope.message).toBe(
      "Captured for Ada Mercer, about 2025-11-12.",
    );
    const singleData = readRecord(singleDay.envelope.result.data, "data");
    expect(readString(singleData["locator"], "locator")).toMatch(
      /^reflection:v2\.r[0-9a-f]{32}$/,
    );

    const spanRun = await cli.inProcess(
      reflectionAddArgs(wiki, textFile, { refersTo: "2025-11-10..2025-11-15" }),
    );
    expect(spanRun.kind).toBe("envelope");
    if (spanRun.kind !== "envelope") return;
    expect(spanRun.envelope.message).toBe(
      "Captured for Ada Mercer, about 2025-11-10..2025-11-15.",
    );

    const batchPath = writeTextFile(
      testFolder("reflection-plan-batch-"),
      "chat.json",
      JSON.stringify({
        version: 1,
        source: "chat",
        window: {
          from: "2025-11-01T00:00:00Z",
          through: "2025-12-01T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "chat-nov-1",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:chat-nov-1",
            occurred: "2025-11-12T10:00:00Z",
            channel: "direct",
          },
        ],
      }),
    );
    await cli.inProcess([
      "ingestion-batch",
      "push",
      "--wiki",
      wiki,
      "--batch",
      batchPath,
    ]);

    const planRun = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    const planData = readRecord(planRun.envelope.result.data, "data");
    const items = readList(planData["items"], "items");
    const remembered = items.filter(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        Reflect.get(entry, "rememberedLater") === true,
    );
    expect(readString(planData["windowLabel"], "windowLabel")).toContain(
      "2025-11",
    );
    expect(remembered.length).toBe(2);
  });
});
