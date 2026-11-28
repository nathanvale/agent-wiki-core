import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runCoreCli,
} from "./support/family-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { runNoteCheck } from "./support/note-check.ts";
import { fingerprint, root } from "./support/wiki.ts";

const cliTimeoutMilliseconds = 10_000;
const secondWikiRoot = join(root, "tests/fixtures/second-wiki");

const expectedNoteCount = 8;
const expectedRenderedTemplates: readonly string[] = [
  "templates/meeting.md",
  "templates/project.md",
  "templates/recipe.md",
  "templates/decision.md",
];

function readWikiNotes(wikiRoot: string): Record<string, string> {
  const notes: Record<string, string> = {};
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory).sort()) {
      const fullPath = join(directory, entry);
      if (statSync(fullPath).isDirectory()) {
        walk(fullPath);
      } else {
        notes[relative(wikiRoot, fullPath)] = readFileSync(fullPath, "utf8");
      }
    }
  };
  walk(join(wikiRoot, "wiki"));
  return notes;
}

describe("second-wiki fixture", () => {
  test("passes family check with zero findings and leaves the fixture untouched", () => {
    const before = fingerprint(secondWikiRoot);
    const run = readFamilyCheckRun(
      runCoreCli(
        ["family", "check", "--wiki", secondWikiRoot],
        cliTimeoutMilliseconds,
      ),
    );

    expect(run.exitCode).toBe(0);
    expect(run.commandIdentity).toBe("agent-wiki-core.family.check");
    expect(run.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(run.notes).toBe(expectedNoteCount);
    expect(run.findings).toEqual([]);
    expect(fingerprint(secondWikiRoot)).toBe(before);
  });

  test("passes note check with zero Markdown findings across all eight notes", () => {
    const before = fingerprint(secondWikiRoot);
    const { exitCode, envelope } = runNoteCheck(
      ["--wiki", secondWikiRoot],
      {},
      root,
      cliTimeoutMilliseconds,
    );

    expect(exitCode).toBe(0);
    expect(envelope.result.commandIdentity).toBe("agent-wiki-core.note.check");
    expect(envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(envelope.result.data).toMatchObject({
      filesChecked: expectedNoteCount,
      findingCount: 0,
      findings: [],
    });
    expect(fingerprint(secondWikiRoot)).toBe(before);
  });

  test("renders all four unfamiliar families with tags: [] when baseTag is absent", () => {
    const run = runCoreCli(
      ["family", "render", "--wiki", secondWikiRoot],
      cliTimeoutMilliseconds,
    );

    expect(run.exitCode).toBe(0);
    expect(run.envelope.result.commandIdentity).toBe(
      "agent-wiki-core.family.render",
    );
    expect(run.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(run.envelope.result.data).not.toBeNull();
    if (run.envelope.result.data === null) return;

    const templates = readObject(
      run.envelope.result.data["familyTemplates"],
      "familyTemplates",
      (record) => record,
    );
    expect(Object.keys(templates)).toEqual([...expectedRenderedTemplates]);
    for (const templatePath of expectedRenderedTemplates) {
      const rendered = readString(
        templates[templatePath],
        `familyTemplates[${templatePath}]`,
      );
      expect(rendered).toContain("\ntags: []\n");
    }
  });

  test("reports policy findings on the same eight notes when built with default table settings", () => {
    const strictTable = {
      families: [
        {
          family: "meeting",
          folder: "wiki/meetings/",
          headings: [
            { name: "Attendees", optional: false },
            { name: "Notes", optional: false },
          ],
        },
        {
          family: "project",
          folder: "wiki/projects/",
          headings: [],
        },
        {
          family: "recipe",
          folder: "wiki/recipes/",
          headings: [
            { name: "Ingredients", optional: false },
            { name: "Method", optional: false },
          ],
        },
        {
          family: "decision",
          folder: "wiki/decisions/",
          headings: [],
        },
      ],
    };
    const wiki = familyWikiFixture({
      table: strictTable,
      notes: readWikiNotes(secondWikiRoot),
    });
    const run = readFamilyCheckRun(
      runCoreCli(["family", "check", "--wiki", wiki], cliTimeoutMilliseconds),
    );

    expect(run.exitCode).toBe(0);
    expect(run.notes).toBe(expectedNoteCount);
    const kinds = new Set(run.findings.map((finding) => finding.kind));
    expect(kinds).toEqual(
      new Set(["family-missing", "name-mismatch", "too-many-tags"]),
    );
  });
});
