import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { writeHeaderFieldText } from "../src/note-surface/obsidian-header.ts";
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
