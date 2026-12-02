import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import type { NoteSurface, SurfaceMount } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { generatedHeaderCases } from "./support/header-field-cases.ts";
import type { HeaderCase } from "./support/header-field-cases.ts";
import { headerCaseFailures, headerRun } from "./support/header-field-runs.ts";

const headerSeed = 186;
const caseCount = 150;
const generationTimeoutMilliseconds = 120_000;

function forwarded(real: NoteSurface): NoteSurface {
  return {
    get profile() {
      return real.profile;
    },
    list: (options) => real.list(options),
    read: (recordId, section, options) => real.read(recordId, section, options),
    prepare: (input) => real.prepare(input),
    preflight: (prepared, signal) => real.preflight(prepared, signal),
    publish: (prepared, run) => real.publish(prepared, run),
    landed: (savedName) => real.landed(savedName),
    removeSavedFile: (savedName) => real.removeSavedFile(savedName),
  };
}

function headerLineRange(lines: readonly string[]): {
  readonly start: number;
  readonly end: number;
} {
  return { start: 0, end: lines.indexOf("---", 1) };
}

function reSerialisingWriter(mount: SurfaceMount): NoteSurface {
  const real = createObsidianNoteSurface(mount);
  let notePath: string | null = null;
  return {
    ...forwarded(real),
    prepare(input) {
      notePath = `${mount.wikiRoot}/${input.base.location.label}`;
      return real.prepare(input);
    },
    async publish(prepared, run) {
      const outcome = await real.publish(prepared, run);
      if (outcome.kind === "written" && notePath !== null) {
        const lines = readFileSync(notePath, "utf8").split("\n");
        const { end } = headerLineRange(lines);
        const fields: unknown = Bun.YAML.parse(lines.slice(1, end).join("\n"));
        const rendered = Object.entries(
          typeof fields === "object" && fields !== null ? fields : {},
        ).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
        writeFileSync(
          notePath,
          ["---", ...rendered, ...lines.slice(end)].join("\n"),
        );
      }
      return outcome;
    },
  };
}

function topLevelKeyLine(line: string): boolean {
  return line !== "" && !/^[ \t#]/.test(line) && !line.startsWith("- ");
}

function columnZeroSpanEnd(lines: readonly string[], start: number): number {
  let end = start + 1;
  while (
    end < lines.length &&
    ((lines[end] ?? "").startsWith(" ") || (lines[end] ?? "").startsWith("- "))
  ) {
    end += 1;
  }
  return end;
}

function insertAfterPrecedingSpan(mount: SurfaceMount): NoteSurface {
  const real = createObsidianNoteSurface(mount);
  let notePath: string | null = null;
  let inserted: readonly string[] = [];
  return {
    ...forwarded(real),
    prepare(input) {
      notePath = `${mount.wikiRoot}/${input.base.location.label}`;
      inserted = input.headerFields
        .filter(
          (write) =>
            write.value !== null &&
            !Object.hasOwn(input.base.context.headerFields, write.name),
        )
        .map((write) => write.name);
      return real.prepare(input);
    },
    async publish(prepared, run) {
      const outcome = await real.publish(prepared, run);
      if (outcome.kind !== "written" || notePath === null) return outcome;
      const lines = readFileSync(notePath, "utf8").split("\n");
      for (const name of inserted) {
        const at = lines.findIndex((line) => line.startsWith(`${name}:`));
        if (at <= 0) continue;
        const moved = lines.splice(at, columnZeroSpanEnd(lines, at) - at);
        let previous = at - 1;
        while (previous > 0 && !topLevelKeyLine(lines[previous] ?? "")) {
          previous -= 1;
        }
        if (previous <= 0) {
          lines.splice(at, 0, ...moved);
          continue;
        }
        lines.splice(columnZeroSpanEnd(lines, previous), 0, ...moved);
      }
      writeFileSync(notePath, lines.join("\n"));
      return outcome;
    },
  };
}

async function generatedFailures(
  cases: readonly HeaderCase[],
  surfaceFor?: (mount: SurfaceMount) => NoteSurface,
): Promise<readonly string[]> {
  const run = headerRun(surfaceFor);
  const failures: string[] = [];
  for (const headerCase of cases) {
    failures.push(...(await headerCaseFailures(run, headerCase)));
  }
  return failures;
}

describe("block markers check 8: the generated header test", () => {
  const cases = generatedHeaderCases(headerSeed, caseCount);

  test("the generated cases cover every old form, write kind, hand shape and line ending", () => {
    expect(new Set(cases.flatMap((item) => item.oldForms))).toEqual(
      new Set(["plain", "quoted", "flow", "block", "empty"]),
    );
    expect(new Set(cases.flatMap((item) => item.writeKinds))).toEqual(
      new Set(["update", "same", "remove", "insert"]),
    );
    expect(
      new Set(
        cases.flatMap((item) =>
          item.handShape === null ? [] : [item.handShape],
        ),
      ),
    ).toEqual(
      new Set([
        "single-quoted",
        "trailing-comment",
        "multi-line",
        "wide-block-list",
        "unindented-block-list",
        "quoted-key",
        "present-twice",
        "unparsed",
      ]),
    );
    expect(new Set(cases.map((item) => item.eol))).toEqual(
      new Set(["\n", "\r\n"]),
    );
    expect(new Set(cases.map((item) => item.expected.kind))).toEqual(
      new Set(["written", "unchanged", "refused"]),
    );
    const blockScalarBeforeInsert = cases.filter(
      (item) =>
        item.writeKinds.includes("insert") &&
        item.units.some((unit) => unit.key === "chapter_length"),
    );
    expect(blockScalarBeforeInsert.length).toBeGreaterThan(0);
  });

  test(
    `block markers check 8: ${String(caseCount)} generated headers (seed ${String(headerSeed)}) keep every byte outside the written fields, change only the written fields' parse, and refuse a hand-shaped field, a field present twice, a quoted key and a header that does not parse with the file unchanged`,
    async () => {
      expect(await generatedFailures(cases)).toEqual([]);
    },
    generationTimeoutMilliseconds,
  );

  test(
    "block markers check 8 negative control: a planted writer that re-serialises the header fails the check",
    async () => {
      const failures = await generatedFailures(cases, reSerialisingWriter);
      expect(failures.join("\n")).toContain(
        "bytes outside the written fields changed",
      );
    },
    generationTimeoutMilliseconds,
  );

  test(
    "block markers check 8 negative control: a planted insert after the span of a block scalar holding a blank line fails the check",
    async () => {
      const failures = await generatedFailures(cases, insertAfterPrecedingSpan);
      expect(failures.join("\n")).toMatch(
        /the header no longer parses|the header's parse changed more than the written fields/,
      );
    },
    generationTimeoutMilliseconds,
  );
});
