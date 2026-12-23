import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HeaderFieldWrite } from "agent-wiki-core/notes";
import { writeHeaderFieldText } from "../src/note-contract/header-text/rules.ts";
import { headerRenderings } from "../src/note-contract/header-text/renderings/rules.ts";
import { headerRun, writeHeaderFields } from "./support/header-field-runs.ts";
import { root } from "./support/wiki.ts";

const savedByPropertyEditor = readFileSync(
  join(root, "tests/fixtures/obsidian-app-header/ada-mercer.md"),
  "utf8",
);

const writes: readonly HeaderFieldWrite[] = [
  {
    name: "summary",
    value: "Ada swims at dawn, and still calls on Sundays.",
  },
  { name: "aliases", value: ["Ada", "[[Ada Mercer]]", "A. M."] },
  { name: "updated", value: "2026-12-01" },
  { name: "next_time", value: "2027-01-10 · Lunch at the pier" },
  {
    name: "open_loops",
    value: ["Return her blue rain jacket", "Ask: is the lease signed?"],
  },
  { name: "last_chapter", value: "2026-11" },
  { name: "chapter_closes", value: "2027-04-01" },
  { name: "last_on_record", value: "2026-11-30" },
  { name: "quiet_on_record", value: "nothing recorded for 2 days, usually 30" },
];

const writtenBySurface = savedByPropertyEditor
  .replace(
    "summary: Ada has been a close friend since 2024, steady through her move to Brampton Bay.",
    "summary: Ada swims at dawn, and still calls on Sundays.",
  )
  .replace(
    'aliases:\n  - Ada\n  - "[[Ada Mercer]]"\n',
    'aliases:\n  - Ada\n  - "[[Ada Mercer]]"\n  - A. M.\n',
  )
  .replace("updated: 2026-10-04", "updated: 2026-12-01")
  .replace(
    "next_time: 2026-12-06 · Sunday coffee at Linden Hill",
    "next_time: 2027-01-10 · Lunch at the pier",
  )
  .replace(
    'open_loops:\n  - Return her blue rain jacket from our September hike\n  - "Ask: how did the studio lease renewal go?"\n',
    'open_loops:\n  - Return her blue rain jacket\n  - "Ask: is the lease signed?"\n',
  )
  .replace("last_chapter: 2026-07", "last_chapter: 2026-11")
  .replace("chapter_closes: 2027-01-01", "chapter_closes: 2027-04-01")
  .replace("last_on_record: 2026-10-20", "last_on_record: 2026-11-30")
  .replace(
    "quiet_on_record: nothing recorded for 41 days, usually 30",
    "quiet_on_record: nothing recorded for 2 days, usually 30",
  );

function plannedFrom(text: string): Record<string, unknown> {
  const lines = text.split("\n");
  const parsed: unknown = Bun.YAML.parse(
    lines.slice(1, lines.indexOf("---", 1)).join("\n"),
  );
  const planned: Record<string, unknown> =
    typeof parsed === "object" && parsed !== null
      ? Object.fromEntries(Object.entries(parsed))
      : {};
  for (const write of writes) Reflect.set(planned, write.name, write.value);
  return planned;
}

describe("block markers check 8: a front matter saved by Obsidian's property editor", () => {
  test("block markers check 8: a front matter laid out as Obsidian's property editor saves it is written without refusal, and only the written fields change", async () => {
    expect(writtenBySurface).not.toBe(savedByPropertyEditor);
    const run = headerRun();
    writeFileSync(run.notePath, savedByPropertyEditor);
    const reply = await writeHeaderFields(run, writes);
    expect(reply.kind).toBe("written");
    expect(reply.text).toBe(writtenBySurface);
    expect(
      writeHeaderFieldText(
        savedByPropertyEditor,
        writes,
        plannedFrom(savedByPropertyEditor),
      ),
    ).toEqual({ ok: true, text: writtenBySurface });
  });

  test("block markers check 8 negative control: without the plain-value rendering the property editor's front matter is refused", () => {
    const withoutPlain = headerRenderings.filter(
      (rendering) => rendering.name !== "plain value",
    );
    expect(withoutPlain.length).toBe(headerRenderings.length - 1);
    const outcome = writeHeaderFieldText(
      savedByPropertyEditor,
      writes,
      plannedFrom(savedByPropertyEditor),
      { renderings: withoutPlain },
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : outcome.repair).toContain(
      'Header field "summary" is not in a form this surface writes',
    );
  });
});
