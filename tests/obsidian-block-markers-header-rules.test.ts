import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { writeHeaderFieldText } from "../src/note-contract/header-text/rules.ts";
import { headerRun, writeHeaderFields } from "./support/header-field-runs.ts";

const header = [
  "---",
  "family: person",
  'summary: "Ada climbs on Sundays."',
  'created: "2024-01-14"',
  "tags: [wiki, people]",
  "record_id: person_ada_mercer",
  "aliases: [Ada]",
  "# kept owner comment",
  "status: active",
  "next_time: 2026-12-06 · Sunday coffee",
  'chapter_closes: "2027-01-01"',
  "owner_extra: kept as typed",
  "---",
];
const body = ["", "## Fixture blocks", "", "Owner body line.", ""];
const note = [...header, ...body].join("\n");

function withHeader(lines: readonly string[]): string {
  return [...lines, ...body].join("\n");
}

async function written(
  writes: Parameters<typeof writeHeaderFields>[1],
  identity?: string,
) {
  const run = headerRun();
  writeFileSync(run.notePath, note);
  return writeHeaderFields(run, writes, identity);
}

describe("block markers check 8: header field rules through the Obsidian route", () => {
  test("block markers check 8: a first last_chapter lands before the first later field in the note contract's order", async () => {
    const reply = await written([{ name: "last_chapter", value: "2026-11" }]);
    expect(reply.kind).toBe("written");
    expect(reply.text).toBe(
      withHeader([
        ...header.slice(0, 10),
        "last_chapter: 2026-11",
        ...header.slice(10),
      ]),
    );
  });

  test("block markers check 8: a field written by another writer is refused naming it, with the note unchanged", async () => {
    const reply = await written([{ name: "status", value: "archived" }]);
    expect(reply.kind).toBe("refused");
    if (reply.kind !== "refused") return;
    expect(reply.fault.kind).toBe("invalid-edit");
    expect(reply.fault.repair).toContain('Header field "status"');
    expect(reply.fault.repair).toContain("writer");
    expect(reply.text).toBe(note);
  });

  test("block markers check 8: a field with no writer is written by any command", async () => {
    const reply = await written(
      [{ name: "aliases", value: ["Ada", "Ada M"] }],
      "other-wiki.other-route.apply",
    );
    expect(reply.kind).toBe("written");
    expect(reply.text).toBe(
      withHeader([
        ...header.slice(0, 6),
        "aliases: [Ada, Ada M]",
        ...header.slice(7),
      ]),
    );
  });

  test("block markers check 8: null removes the field's span and nothing else", async () => {
    const reply = await written([{ name: "next_time", value: null }]);
    expect(reply.kind).toBe("written");
    expect(reply.text).toBe(
      withHeader([...header.slice(0, 9), ...header.slice(10)]),
    );
  });

  test("block markers check 8: values such as true, null and 2024 are quoted, and spec Z check 10's summary holding a colon and a link is quoted while a list stays a list", async () => {
    const reply = await written([
      { name: "summary", value: "Ada: met at [[Linden Hill]]" },
      { name: "aliases", value: ["true", "null", "2024", "Ada"] },
    ]);
    expect(reply.kind).toBe("written");
    expect(reply.text).toBe(
      withHeader([
        header[0] ?? "",
        header[1] ?? "",
        'summary: "Ada: met at [[Linden Hill]]"',
        ...header.slice(3, 6),
        'aliases: ["true", "null", "2024", Ada]',
        ...header.slice(7),
      ]),
    );
  });

  test("block markers check 8: a missing field whose next key has no line of its own is refused naming both, with the note unchanged", async () => {
    const run = headerRun();
    const flowOwner = withHeader([
      ...header.slice(0, 10),
      "owner_flow: [first,",
      "  second]",
      ...header.slice(10, 11),
      "---",
    ]);
    writeFileSync(run.notePath, flowOwner);
    const reply = await writeHeaderFields(run, [
      { name: "last_chapter", value: "2026-11" },
    ]);
    expect(reply.kind).toBe("refused");
    if (reply.kind !== "refused") return;
    expect(reply.fault.kind).toBe("invalid-edit");
    expect(reply.fault.repair).toBe(
      'Header field "owner_flow" has no line of its own, so "last_chapter" cannot be placed before it; nothing was written. Write owner_flow: at the start of a line and run the command again.',
    );
    expect(reply.text).toBe(flowOwner);
  });

  test("block markers check 8: the re-parse guard refuses a write whose new header would read other than planned", () => {
    const parsed: unknown = Bun.YAML.parse(header.slice(1, -1).join("\n"));
    const planned = {
      ...(typeof parsed === "object" && parsed !== null
        ? Object.fromEntries(Object.entries(parsed))
        : {}),
      status: "archived",
      last_chapter: "2026-11",
    };
    expect(
      writeHeaderFieldText(
        note,
        [{ name: "last_chapter", value: "2026-11" }],
        planned,
      ),
    ).toEqual({
      ok: false,
      repair:
        'Writing header field "last_chapter" would change how the rest of the header fields read; nothing was written. Check the lines around it and run the command again.',
    });
  });
});

const wordsWrittenQuoted = ["yes", "no", "on", "off", "y", "n", "Yes", "OFF"];

const handTypedUnquoted: readonly {
  readonly rendering: string;
  readonly field: string;
  readonly lines: (word: string) => readonly string[];
  readonly value: string | readonly string[];
}[] = [
  {
    rendering: "plain value",
    field: "summary",
    lines: (word) => [`summary: ${word}`],
    value: "Ada climbs on Sundays.",
  },
  {
    rendering: "flow list",
    field: "aliases",
    lines: (word) => [`aliases: [Ada, ${word}]`],
    value: ["Ada"],
  },
  {
    rendering: "two-space block list",
    field: "aliases",
    lines: (word) => ["aliases:", "  - Ada", `  - ${word}`],
    value: ["Ada"],
  },
];

describe("block markers check 8: an item the writer would quote, typed unquoted by hand, is not a rendering", () => {
  test(`block markers check 8: ${String(wordsWrittenQuoted.length * handTypedUnquoted.length)} hand-typed unquoted words across the plain, flow and block renderings are each refused naming the field, with the note unchanged`, async () => {
    const accepted: string[] = [];
    for (const word of wordsWrittenQuoted) {
      for (const item of handTypedUnquoted) {
        const run = headerRun();
        const owned = withHeader(
          header.flatMap((line) =>
            line.startsWith(`${item.field}: `) ? item.lines(word) : [line],
          ),
        );
        writeFileSync(run.notePath, owned);
        const reply = await writeHeaderFields(run, [
          { name: item.field, value: item.value },
        ]);
        const refusedNamingField =
          reply.kind === "refused" &&
          reply.fault.kind === "invalid-edit" &&
          reply.fault.repair.startsWith(
            `Header field "${item.field}" is not in a form this surface writes`,
          );
        if (!refusedNamingField || reply.text !== owned) {
          accepted.push(`${item.rendering} "${word}": ${reply.kind}`);
        }
      }
    }
    expect(accepted).toEqual([]);
  });

  test("block markers check 8: the same words quoted as the writer writes them are a rendering and are written", async () => {
    const run = headerRun();
    writeFileSync(
      run.notePath,
      withHeader(
        header.map((line) =>
          line.startsWith("aliases: ") ? 'aliases: [Ada, "yes"]' : line,
        ),
      ),
    );
    const reply = await writeHeaderFields(run, [
      { name: "aliases", value: ["Ada", "no"] },
    ]);
    expect(reply.kind).toBe("written");
    expect(reply.text).toContain('aliases: [Ada, "no"]\n');
  });
});

const duplicateKeySpellingCases: readonly {
  readonly label: string;
  readonly lines: readonly string[];
  readonly expected: ReturnType<typeof writeHeaderFieldText>;
}[] = [
  {
    label: "double-quoted key beside plain key",
    lines: ["title: X", '"summary": A.', "summary: B."],
    expected: {
      ok: false,
      repair:
        'Header field "summary" appears 2 times in the header fields; nothing was written. Repair: keep one line for it and run the command again.',
    },
  },
  {
    label: "single-quoted key beside plain key",
    lines: ["title: X", "'summary': A.", "summary: B."],
    expected: {
      ok: false,
      repair:
        'Header field "summary" appears 2 times in the header fields; nothing was written. Repair: keep one line for it and run the command again.',
    },
  },
  {
    label: "space before colon beside plain key",
    lines: ["title: X", "summary : A.", "summary: B."],
    expected: {
      ok: false,
      repair:
        'Header field "summary" appears 2 times in the header fields; nothing was written. Repair: keep one line for it and run the command again.',
    },
  },
  {
    label: "single plain key",
    lines: ["title: X", "summary: B."],
    expected: {
      ok: true,
      text: ["---", "title: X", "summary: C.", "---", ""].join("\n"),
    },
  },
];

describe("block markers check 8: a written field present under a second key spelling is refused", () => {
  for (const row of duplicateKeySpellingCases) {
    test(`block markers check 8: ${row.label}`, () => {
      const text = ["---", ...row.lines, "---", ""].join("\n");
      expect(
        writeHeaderFieldText(text, [{ name: "summary", value: "C." }], {
          title: "X",
          summary: "C.",
        }),
      ).toEqual(row.expected);
    });
  }
});
