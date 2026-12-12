import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { readObject, readString, readStringArray } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const personNoteArchetypesPath = join(
  root,
  "tests/fixtures/person-note-wiki/archetypes.json",
);
const realProcessTimeout = testTimeoutForCommands(5);

function createPlanRunner(stateHome: string) {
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

function setArchetypesOnNote(wiki: string, names: readonly string[]): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  const block = names.map((name) => `  - ${name}`).join("\n");
  writeFileSync(
    notePath,
    noteText.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\narchetypes:\n${block}\n`,
    ),
    "utf8",
  );
}

type OracleCueInput = {
  readonly label: string;
  readonly kinds: readonly string[];
};

function mergeOracleCue(
  merged: { readonly label: string; readonly kinds: string[] }[],
  cue: OracleCueInput,
): void {
  const existing = merged.find((item) => item.label === cue.label);
  if (existing === undefined) {
    merged.push({ label: cue.label, kinds: [...new Set(cue.kinds)] });
    return;
  }
  for (const kind of cue.kinds) {
    if (!existing.kinds.includes(kind)) existing.kinds.push(kind);
  }
}

function oracleComposePlanCues(
  perArchetypeCues: readonly (readonly OracleCueInput[])[],
): readonly OracleCueInput[] {
  const maxTurns = Math.max(0, ...perArchetypeCues.map((list) => list.length));
  const merged: { readonly label: string; readonly kinds: string[] }[] = [];
  for (let turn = 0; turn < maxTurns; turn += 1) {
    for (const cues of perArchetypeCues) {
      const cue = cues[turn];
      if (cue !== undefined) mergeOracleCue(merged, cue);
    }
  }
  return [
    { label: "Next", kinds: [] },
    ...merged,
    { label: "Open loop", kinds: [] },
  ];
}

function oracleSinglePassWording(
  wording: string,
  book: string,
  author: string,
): string {
  const bookIndex = wording.indexOf("<BOOK>");
  const authorIndex = wording.indexOf("<AUTHOR>");
  if (bookIndex < authorIndex) {
    return `${wording.slice(0, bookIndex)}${book}${wording.slice(bookIndex + 6, authorIndex)}${author}${wording.slice(authorIndex + 8)}`;
  }
  return `${wording.slice(0, authorIndex)}${author}${wording.slice(authorIndex + 8, bookIndex)}${book}${wording.slice(bookIndex + 6)}`;
}

function realCliEnv(stateHome: string): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: fixedClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  };
}

describe("spec L2 ticket 3: chapter plan cues, worded lenses, and archetypeFields", () => {
  test("note with no archetypes emits opening Next and closing Open loop cues, empty lenses, and empty archetypeFields", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    const cli = createPlanRunner(stateHome);
    const run = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") throw new Error("Expected envelope");
    expect(run.exitCode, run.envelope.message).toBe(0);
    const data = readObject(run.envelope.result.data, "planData", (f) => f);
    expect(data["cues"]).toEqual([
      { label: "Next", kinds: [] },
      { label: "Open loop", kinds: [] },
    ]);
    expect(data["lenses"]).toEqual([]);
    expect(data["archetypeFields"]).toEqual([]);
  });

  test("composes cues in turn order merging shared labels across friend and parent, plus lenses and archetypeFields against independent oracle", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    const fixtureTableText = readFileSync(personNoteArchetypesPath, "utf8");
    writeFileSync(join(wiki, "archetypes.json"), fixtureTableText, "utf8");
    setArchetypesOnNote(wiki, ["friend", "parent", "partner"]);

    const cli = createPlanRunner(stateHome);
    const run = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") throw new Error("Expected envelope");
    expect(run.exitCode, run.envelope.message).toBe(0);
    const data = readObject(run.envelope.result.data, "planData", (f) => f);

    const expectedCues = oracleComposePlanCues([
      [
        { label: "Ask about", kinds: ["catch-up"] },
        { label: "Watch for", kinds: ["catch-up"] },
      ],
      [
        { label: "Ask about", kinds: ["family-check-in"] },
        { label: "Check in on", kinds: ["family-check-in"] },
      ],
      [
        { label: "Protect", kinds: ["ritual"] },
        { label: "Appreciate", kinds: ["ritual"] },
      ],
    ]);
    expect(data["cues"]).toEqual(expectedCues);

    const wording =
      "Use the lens of <BOOK> by <AUTHOR>. First state the book's three core ideas in one line each, then apply them.";
    expect(data["lenses"]).toEqual([
      {
        book: "Porchlight Notes on Old Friendships",
        author: "Bramwell Fenwick",
        wording: oracleSinglePassWording(
          wording,
          "Porchlight Notes on Old Friendships",
          "Bramwell Fenwick",
        ),
        grounding: null,
      },
      {
        book: "Orchard Letters for Grown Children",
        author: "Orin Marwick",
        wording: oracleSinglePassWording(
          wording,
          "Orchard Letters for Grown Children",
          "Orin Marwick",
        ),
        grounding: null,
      },
      {
        book: "Two Kettles on a Rainy Sill",
        author: "Soraia Veldman",
        wording: oracleSinglePassWording(
          wording,
          "Two Kettles on a Rainy Sill",
          "Soraia Veldman",
        ),
        grounding: "ask what they would do again",
      },
    ]);

    expect(data["archetypeFields"]).toEqual([
      {
        name: "ask_about",
        means: "Open Ask about rows I want to raise",
        valueType: "list",
        required: false,
        writer: "nightly",
        maxLength: 120,
      },
    ]);
  });

  test("single-pass lens wording replacement preserves hostile titles containing $&, $$, $', <AUTHOR>, and <BOOK> verbatim", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    const hostileBook = "Notes on <AUTHOR> $& $$ $' in Practice";
    const hostileAuthor = "A. <BOOK> $& $$ $' Author";
    const lensWording =
      "Read <BOOK> by <AUTHOR> and list three ideas before drafting.";
    writeFileSync(
      join(wiki, "archetypes.json"),
      JSON.stringify({
        formatVersion: 1,
        lensWording,
        archetypes: {
          alpha: {
            version: 1,
            about: "Alpha archetype with hostile lens strings.",
            privacyLevel: "normal",
            sections: [],
            kinds: [],
            questions: ["What shifted?"],
            lens: {
              book: hostileBook,
              author: hostileAuthor,
              grounding: "keep tokens literal: $& $$ $' <BOOK> <AUTHOR>",
            },
          },
        },
      }),
      "utf8",
    );
    setArchetypesOnNote(wiki, ["alpha"]);

    const cli = createPlanRunner(stateHome);
    const run = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") throw new Error("Expected envelope");
    expect(run.exitCode, run.envelope.message).toBe(0);
    const data = readObject(run.envelope.result.data, "planData", (f) => f);
    const lenses = readRecordsArray(data["lenses"], "planData.lenses");
    expect(lenses).toHaveLength(1);
    const firstLens = lenses[0];
    if (firstLens === undefined) throw new Error("Expected one lens");
    expect(readString(firstLens["book"], "lens.book")).toBe(hostileBook);
    expect(readString(firstLens["author"], "lens.author")).toBe(hostileAuthor);
    expect(readString(firstLens["wording"], "lens.wording")).toBe(
      oracleSinglePassWording(lensWording, hostileBook, hostileAuthor),
    );
    expect(readString(firstLens["grounding"], "lens.grounding")).toBe(
      "keep tokens literal: $& $$ $' <BOOK> <AUTHOR>",
    );
  });

  test(
    "real CLI chapter plan prints JSON and --plain cues, lenses, and archetypeFields with empty stderr",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      const fixtureTableText = readFileSync(personNoteArchetypesPath, "utf8");
      writeFileSync(join(wiki, "archetypes.json"), fixtureTableText, "utf8");
      setArchetypesOnNote(wiki, ["friend", "parent", "partner"]);
      const cliEnv = realCliEnv(stateHome);

      const jsonRun = runConsumerCli(
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        realProcessTimeout,
        cliEnv,
      );
      expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
      const data = readObject(
        jsonRun.envelope.result.data,
        "jsonPlan",
        (f) => f,
      );
      const cues = readRecordsArray(data["cues"], "jsonPlan.cues");
      expect(cues[0]).toEqual({ label: "Next", kinds: [] });
      expect(cues[1]).toEqual({
        label: "Ask about",
        kinds: ["catch-up", "family-check-in"],
      });
      expect(cues[cues.length - 1]).toEqual({ label: "Open loop", kinds: [] });
      expect(readStringArray(data["archetypes"], "archetypes")).toEqual([
        "friend",
        "parent",
        "partner",
      ]);

      const plainRun = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: cliEnv },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stderr).toBe("");
      expect(plainRun.stdout).toContain(
        [
          "Cues:",
          "- Next",
          "- Ask about (catch-up, family-check-in)",
          "- Protect (ritual)",
          "- Watch for (catch-up)",
          "- Check in on (family-check-in)",
          "- Appreciate (ritual)",
          "- Open loop",
        ].join("\n"),
      );
      expect(plainRun.stdout).toContain(
        "Lenses:\n- Porchlight Notes on Old Friendships by Bramwell Fenwick: Use the lens of Porchlight Notes on Old Friendships by Bramwell Fenwick. First state the book's three core ideas in one line each, then apply them.",
      );
      expect(plainRun.stdout).toContain(
        "- Two Kettles on a Rainy Sill by Soraia Veldman (ask what they would do again): Use the lens of Two Kettles on a Rainy Sill by Soraia Veldman. First state the book's three core ideas in one line each, then apply them.",
      );
      expect(plainRun.stdout).toContain(
        "Archetype fields:\n- ask_about (list, nightly): Open Ask about rows I want to raise",
      );
    },
    realProcessTimeout,
  );
});
