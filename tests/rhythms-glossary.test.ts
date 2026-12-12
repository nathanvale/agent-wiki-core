import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { get_encoding } from "tiktoken";
import { readGlossary } from "../scripts/glossary.ts";
import { root } from "./support/wiki.ts";

const glossaryLimit = 5000;
const mapRoom = 50;
const editedGlossaries = [
  "GLOSSARY-MAP.md",
  "docs/rhythms/GLOSSARY.md",
  "docs/relationship/GLOSSARY.md",
  "docs/relationship/generated-blocks/GLOSSARY.md",
  "docs/relationship/capture/GLOSSARY.md",
  "docs/item-store/GLOSSARY.md",
  "docs/relationship/archetypes/GLOSSARY.md",
] as const;

function textOf(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

function tokenCounts(text: string): readonly number[] {
  return (["o200k_base", "cl100k_base"] as const).map((name) => {
    const encoding = get_encoding(name);
    try {
      return encoding.encode_ordinary(text).length;
    } finally {
      encoding.free();
    }
  });
}

function termsOf(text: string): readonly string[] {
  return readGlossary(text).terms.map((term) => term.name);
}

function entryOf(text: string, term: string): string {
  const start = text.indexOf(`**${term}**:`);
  if (start < 0) return "";
  const end = text.indexOf("\n\n", start);
  return text.slice(start, end < 0 ? undefined : end);
}

describe("rhythms words", () => {
  test("the rhythms glossary defines its eight terms and the other glossaries hold theirs", () => {
    expect(termsOf(textOf("docs/rhythms/GLOSSARY.md"))).toEqual([
      "Rhythm",
      "Nightly order",
      "Nightly run",
      "Unattended mode",
      "Rhythm status",
      "Rhythm problem",
      "Missed night",
      "Morning line",
    ]);
    expect(
      termsOf(textOf("docs/relationship/generated-blocks/GLOSSARY.md")),
    ).toContain("Out-of-date brief");
    expect(termsOf(textOf("docs/relationship/capture/GLOSSARY.md"))).toContain(
      "Uncited item",
    );
    expect(
      entryOf(textOf("docs/relationship/GLOSSARY.md"), "Nightly writer"),
    ).toContain(
      "_Avoid_: nightly run, nightly job (the whole night; see Nightly run)",
    );
  });

  test("every edited glossary and the map stay within 5,000 tokens in both encodings, and the map keeps 50 tokens of room", () => {
    const over = editedGlossaries.flatMap((path) =>
      tokenCounts(textOf(path)).some((count) => count > glossaryLimit)
        ? [path]
        : [],
    );
    expect(over).toEqual([]);
    const mapCounts = tokenCounts(textOf("GLOSSARY-MAP.md"));
    expect(Math.max(...mapCounts)).toBeLessThanOrEqual(glossaryLimit - mapRoom);
  });

  test("the map has the Rhythms row, its relation line, the names clause, the status pair and the four trimmed Owns cells", () => {
    const map = textOf("GLOSSARY-MAP.md");
    for (const expected of [
      "[docs/rhythms/GLOSSARY.md]",
      "**Rhythms → Ingestion, Relationship**: the nightly run uses their changing routes in unattended mode, and rhythm status reads both. Neither reads Rhythms.",
      "rhythm terms live in [docs/rhythms/GLOSSARY.md#names-in-code]",
      "**Rhythm status** says what each rhythm owes today. A record's **Status** is none of them.",
      "The kernel's own words, such as Pin, Add-on, Repair action and Kernel station",
      "The template's own words this repository uses, such as Template, Pin move, Gate and Recorded hit",
      "The frozen CLI contract words, such as Command, Station, Cause code and Envelope",
      "The ingestion capability's words, such as connectors, batches and items, locator schemes, pushes, the store epoch and party keys",
    ]) {
      expect(map).toContain(expected);
    }
  });
});

describe("Weekly log words for the nightly run", () => {
  test("the Weekly log definition names the nightly run, its map pair speaks of the owner's relationships, and Coming-up entry moved word for word beside Generated block", () => {
    const archetypes = textOf("docs/relationship/archetypes/GLOSSARY.md");
    const generatedBlocks = textOf(
      "docs/relationship/generated-blocks/GLOSSARY.md",
    );
    expect(entryOf(archetypes, "Weekly log").replaceAll("\n", " ")).toContain(
      "Commands append its rows, with the owner present or, for events and facts resting on pushed evidence, in a nightly run.",
    );
    expect(textOf("GLOSSARY-MAP.md")).toContain(
      "The **Weekly log** holds dated events about the owner's relationships.",
    );
    expect(termsOf(archetypes)).not.toContain("Coming-up entry");
    expect(termsOf(generatedBlocks).slice(0, 2)).toEqual([
      "Generated block",
      "Coming-up entry",
    ]);
    expect(entryOf(generatedBlocks, "Coming-up entry")).toBe(
      [
        "**Coming-up entry**:",
        "One dated item about the record's person in the Coming up block: a plan,",
        "booking, open commitment, scheduled item or birthday, generated from the",
        "weekly log, scheduled sources and the person's contact. It stays in view until",
        "it happens or is closed; an open commitment stays after its date.",
        "_Avoid_: upcoming entry, upcoming item, reminder, to-do, event",
      ].join("\n"),
    );
  });
});

describe("ADR 0020", () => {
  test("records that rows a nightly run adds carry no mark, that the choice cannot be undone once logs mix, and the Nightly run entry links it", () => {
    const names = readdirSync(join(root, "docs/adr")).filter((name) =>
      name.startsWith("0020-"),
    );
    expect(names).toEqual(["0020-rows-a-nightly-run-adds-carry-no-mark.md"]);
    const adr = textOf(`docs/adr/${names[0] ?? ""}`);
    expect(adr).toContain("The rows it appends carry no mark");
    expect(adr).toContain("This choice cannot be undone once logs mix.");
    expect(adr).toContain("It is not a boundary against the drafting agent");
    expect(
      entryOf(textOf("docs/rhythms/GLOSSARY.md"), "Nightly run"),
    ).toContain("(../adr/0020-rows-a-nightly-run-adds-carry-no-mark.md)");
  });
});
