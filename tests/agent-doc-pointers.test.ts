import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { trackedFiles } from "../scripts/glossary.ts";
import {
  createTrackedRepoIndex,
  evaluatePointers,
  listAgentDocs,
  pointersInText,
} from "./support/doc-pointer-rules.ts";
import {
  readRecordedDocPointers,
  recordedDocPointersFile,
} from "./support/recorded-doc-pointers.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

function withTempRepo<T>(run: (dir: string) => T): T {
  const dir = testFolder("wcore-481b-");
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("agent doc pointers", () => {
  const repoTrackedIndex = createTrackedRepoIndex(trackedFiles(root));

  test("every relative link, anchor and backticked path in agent-facing docs resolves, apart from active recorded misses", () => {
    const files = listAgentDocs(root);
    expect(files).toContain("AGENTS.md");
    expect(files).toContain("CODING_STANDARDS.md");
    expect(files).toContain(".agents/skills/maintain-agent-wiki-core/SKILL.md");
    const pointers = files.flatMap((file) =>
      pointersInText(
        root,
        file,
        readFileSync(join(root, file), "utf8"),
        repoTrackedIndex,
      ),
    );
    expect(pointers.length).toBeGreaterThan(50);
    const recorded = readRecordedDocPointers(root, "agent-doc-pointers");
    expect(evaluatePointers({ repoRoot: root, pointers, recorded })).toEqual(
      [],
    );
  });

  test("positive control: known-good link and backticked file anchor pass", () => {
    const sample = [
      "See [glossary map](GLOSSARY-MAP.md).",
      "Read `docs/agents/issue-tracker.md#wayfinding-operations`.",
      "Read `AGENTS.md#words`.",
    ].join("\n");
    const pointers = pointersInText(
      root,
      "AGENTS.md",
      sample,
      repoTrackedIndex,
    );
    expect(pointers).toHaveLength(3);
    expect(
      evaluatePointers({ repoRoot: root, pointers, recorded: [] }),
    ).toEqual([]);
    const subdirSameFile = pointersInText(
      root,
      "docs/agents/issue-tracker.md",
      "Jump to [wayfinding](#wayfinding-operations).",
      repoTrackedIndex,
    );
    expect(subdirSameFile).toHaveLength(1);
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: subdirSameFile,
        recorded: [],
      }),
    ).toEqual([]);
  });

  test("class check: skips closed template and turbo blocks, fences and consumer wiki paths while refusing broken links, anchors, paths, unclosed or repo-owned blocks, and stale recorded entries", () => {
    const skippedDoc = [
      "<!-- BEGIN:agent-repo-template-check-routes -->",
      "Read `src/nope/template-only.ts` inside a closed template block.",
      "<!-- END:agent-repo-template-check-routes -->",
      "<!-- BEGIN:turborepo-agent-rules -->",
      "Read `docs/README.md` inside turbo.",
      "<!-- END:turborepo-agent-rules -->",
      "```md",
      "[broken](docs/does-not-exist.md) `src/nope/missing.ts`",
      "```",
      "Consumer paths `wiki/people/ada.md` and `templates/person.md` stay consumer-owned.",
    ].join("\n");
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: pointersInText(
          root,
          "AGENTS.md",
          skippedDoc,
          repoTrackedIndex,
        ),
        recorded: [],
      }),
    ).toEqual([]);

    const badDocs = [
      {
        file: "docs/agents/domain.md",
        text: "Broken [link](../../NOPE.md).",
        expected: "docs/agents/domain.md:1 ../../NOPE.md does not exist.",
      },
      {
        file: "AGENTS.md",
        text: "Bad anchor `docs/agents/issue-tracker.md#missing-heading`.",
        expected:
          "AGENTS.md:1 docs/agents/issue-tracker.md#missing-heading has no heading anchor #missing-heading.",
      },
      {
        file: "docs/agents/triage-labels.md",
        text: "Bad link [anchor](issue-tracker.md#missing-heading).",
        expected:
          "docs/agents/triage-labels.md:1 issue-tracker.md#missing-heading has no heading anchor #missing-heading.",
      },
      {
        file: "AGENTS.md",
        text: "Bad root anchor `AGENTS.md#missing-root-heading`.",
        expected:
          "AGENTS.md:1 AGENTS.md#missing-root-heading has no heading anchor #missing-root-heading.",
      },
      {
        file: "docs/agents/issue-tracker.md",
        text: "Bad same-file [anchor](#missing-same-file).",
        expected:
          "docs/agents/issue-tracker.md:1 #missing-same-file has no heading anchor #missing-same-file.",
      },
      {
        file: "docs/agents/domain.md",
        text: "Stale path `src/nope/missing.ts`.",
        expected: "docs/agents/domain.md:1 src/nope/missing.ts does not exist.",
      },
      {
        file: "docs/agents/domain.md",
        text: [
          "<!-- BEGIN:wiki-core-own-block -->",
          "Stale path `src/nope/own-block.ts`.",
          "<!-- END:wiki-core-own-block -->",
        ].join("\n"),
        expected:
          "docs/agents/domain.md:2 src/nope/own-block.ts does not exist.",
      },
      {
        file: "docs/agents/domain.md",
        text: [
          "<!-- BEGIN:agent-repo-template-unclosed -->",
          "Stale path `src/nope/unclosed-block.ts`.",
        ].join("\n"),
        expected:
          "docs/agents/domain.md:2 src/nope/unclosed-block.ts does not exist.",
      },
      {
        file: "docs/agents/domain.md",
        text: "Misspelt root anchor `CODING_STANDARD.md#comments`.",
        expected:
          "docs/agents/domain.md:1 CODING_STANDARD.md#comments does not exist.",
      },
    ];
    for (const badDoc of badDocs) {
      const problems = evaluatePointers({
        repoRoot: root,
        pointers: pointersInText(
          root,
          badDoc.file,
          badDoc.text,
          repoTrackedIndex,
        ),
        recorded: [],
      });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(badDoc.expected);
      expect(problems[0]).toContain("Repair:");
    }

    const staleProblems = evaluatePointers({
      repoRoot: root,
      pointers: [],
      recorded: [
        {
          file: "CODING_STANDARDS.md",
          line: 55,
          targets: ["tests/template/bootstrap"],
          scopes: ["agent-doc-pointers"],
          reason: "repaired miss",
        },
      ],
    });
    expect(staleProblems).toHaveLength(1);
    expect(staleProblems[0]).toContain(
      "CODING_STANDARDS.md:55 recorded miss tests/template/bootstrap no longer matches in agent-doc-pointers (removed, repaired or moved).",
    );
    expect(staleProblems[0]).toContain("Repair: update or delete");
  });

  test("refuses misspelt first-folder backticked paths while allowing non-repository slash text, scoped packages and consumer wiki paths", () => {
    const allowed =
      "Use `and/or`, `@scope/name`, `wiki/people/ada.md`, `templates/person.md`, `nathanvale/agent-wiki-core`, `nathanvale/agent-wiki-core#481`, `github.com/x/y`, `a/b/c`, `0.5/1.0/2.0`, `agent-cli-kernel/addons/`, and `./notes`.";
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: pointersInText(root, "AGENTS.md", allowed, repoTrackedIndex),
        recorded: [],
      }),
    ).toEqual([]);

    const misspelt =
      "Read `srrc/note/rules.ts`, `tets/support/x.ts`, and `srrc/note/`.";
    const problems = evaluatePointers({
      repoRoot: root,
      pointers: pointersInText(root, "AGENTS.md", misspelt, repoTrackedIndex),
      recorded: [],
    });
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain(
      "AGENTS.md:1 srrc/note/rules.ts does not exist.",
    );
    expect(problems[0]).toContain("Repair:");
    expect(problems[1]).toContain(
      "AGENTS.md:1 tets/support/x.ts does not exist.",
    );
    expect(problems[1]).toContain("Repair:");
    expect(problems[2]).toContain("AGENTS.md:1 srrc/note/ does not exist.");
    expect(problems[2]).toContain("Repair:");
  });

  test("checks backticked root files without anchors while allowing consumer wiki and other non-root filenames", () => {
    const allowed =
      "Read `AGENTS.md`, `GLOSSARY-MAP.md`, `recorded-surface.json`, `index.md`, `log.md`, `wiki.config.json`, `family-table.json`, `SKILL.md`, `app.json`, `workspace.json`, `templates.json`, `verify.ts`, `weekly-log.tsv`, and `data.entry`.";
    const allowedPointers = pointersInText(
      root,
      "AGENTS.md",
      allowed,
      repoTrackedIndex,
    );
    expect(allowedPointers.map((pointer) => pointer.target)).toEqual([
      "AGENTS.md",
      "GLOSSARY-MAP.md",
      "recorded-surface.json",
    ]);
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: allowedPointers,
        recorded: [],
      }),
    ).toEqual([]);

    const missing = "Read `GLOSARY-MAP.md` and `recorded-surfae.json`.";
    const problems = evaluatePointers({
      repoRoot: root,
      pointers: pointersInText(root, "AGENTS.md", missing, repoTrackedIndex),
      recorded: [],
    });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("AGENTS.md:1 GLOSARY-MAP.md does not exist.");
    expect(problems[0]).toContain("Repair:");
    expect(problems[1]).toContain(
      "AGENTS.md:1 recorded-surfae.json does not exist.",
    );
    expect(problems[1]).toContain("Repair:");
  });

  test("keeps root-file targets in recorded agent-doc entries so they match and go stale", () => {
    const entry = {
      file: "AGENTS.md",
      line: 1,
      targets: ["GLOSARY-MAP.md"],
      scopes: ["agent-doc-pointers" as const],
      reason: "seeded root-file recorded miss",
    };
    const activeProblems = evaluatePointers({
      repoRoot: root,
      pointers: pointersInText(
        root,
        "AGENTS.md",
        "See `GLOSARY-MAP.md`.",
        repoTrackedIndex,
      ),
      recorded: [entry],
    });
    expect(activeProblems).toEqual([]);

    const staleProblems = evaluatePointers({
      repoRoot: root,
      pointers: [],
      recorded: [entry],
    });
    expect(staleProblems).toHaveLength(1);
    expect(staleProblems[0]).toContain(
      "AGENTS.md:1 recorded miss GLOSARY-MAP.md no longer matches in agent-doc-pointers",
    );
    expect(staleProblems[0]).toContain("Repair:");
  });

  test("malformed or missing recorded-doc-pointers.json names file, cause and Repair", () => {
    withTempRepo((dir) => {
      expect(() => readRecordedDocPointers(dir, "agent-doc-pointers")).toThrow(
        /tests\/recorded-doc-pointers\.json.*could not be read.*Repair:/,
      );

      mkdirSync(join(dir, "tests"), { recursive: true });
      writeFileSync(join(dir, recordedDocPointersFile), "{ not valid json");
      expect(() => readRecordedDocPointers(dir, "agent-doc-pointers")).toThrow(
        /tests\/recorded-doc-pointers\.json.*not valid JSON.*Repair:/,
      );

      writeFileSync(
        join(dir, recordedDocPointersFile),
        JSON.stringify({ entries: [{ file: "AGENTS.md" }] }),
      );
      expect(() => readRecordedDocPointers(dir, "agent-doc-pointers")).toThrow(
        /tests\/recorded-doc-pointers\.json.*schema.*Repair:/,
      );

      writeFileSync(
        join(dir, recordedDocPointersFile),
        JSON.stringify({
          entries: [
            {
              file: "AGENTS.md",
              line: 1,
              targets: ["MISSING-ROOT.md"],
              scopes: ["agent-doc-pointers"],
              reason: "valid entry",
            },
          ],
        }),
      );
      expect(readRecordedDocPointers(dir, "agent-doc-pointers")).toHaveLength(
        1,
      );
    });
  });

  test("reads titled links and reference-style links while skipping image references", () => {
    const good = [
      "See [glossary](GLOSSARY-MAP.md \"Glossary map\"), [single](<GLOSSARY-MAP.md> 'Single'), [paren](GLOSSARY-MAP.md (Paren)), [ref][map], [map][], [map], and ![img][map].",
      "",
      '[map]: GLOSSARY-MAP.md "Map title"',
    ].join("\n");
    const goodPointers = pointersInText(
      root,
      "AGENTS.md",
      good,
      repoTrackedIndex,
    );
    expect(goodPointers.map((pointer) => pointer.target)).toEqual([
      "GLOSSARY-MAP.md",
      "GLOSSARY-MAP.md",
      "GLOSSARY-MAP.md",
      "GLOSSARY-MAP.md",
      "GLOSSARY-MAP.md",
      "GLOSSARY-MAP.md",
    ]);
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: goodPointers,
        recorded: [],
      }),
    ).toEqual([]);

    const bad = [
      'Broken [titled](NOPE-TITLED.md "Missing") and [ref][broken-ref].',
      "",
      "[broken-ref]: NOPE-REF.md",
    ].join("\n");
    const problems = evaluatePointers({
      repoRoot: root,
      pointers: pointersInText(root, "AGENTS.md", bad, repoTrackedIndex),
      recorded: [],
    });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("AGENTS.md:1 NOPE-TITLED.md does not exist.");
    expect(problems[0]).toContain("Repair:");
    expect(problems[1]).toContain("AGENTS.md:1 NOPE-REF.md does not exist.");
    expect(problems[1]).toContain("Repair:");

    const footnote = ["A claim[^note].", "", "[^note]: Ibid."].join("\n");
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: pointersInText(root, "AGENTS.md", footnote, repoTrackedIndex),
        recorded: [],
      }),
    ).toEqual([]);
  });

  test("tracks fence character and length across generated openers of length 3 to 6", () => {
    for (const char of ["`", "~"] as const) {
      const otherChar = char === "`" ? "~" : "`";
      for (let length = 3; length <= 6; length += 1) {
        const opener = char.repeat(length);
        const shorter = char.repeat(length - 1);
        const innerLines =
          length > 3
            ? [
                `${shorter}md`,
                "[inside](NOPE-INSIDE.md) `srrc/inside.ts`",
                shorter,
              ]
            : [];
        const doc = [
          `${opener}md`,
          ...innerLines,
          `${otherChar.repeat(length)}`,
          "[still-inside](NOPE-STILL-INSIDE.md)",
          opener,
          "[after-fence](GLOSSARY-MAP.md)",
        ].join("\n");
        const pointers = pointersInText(
          root,
          "AGENTS.md",
          doc,
          repoTrackedIndex,
        );
        expect(pointers.map((pointer) => pointer.target)).toEqual([
          "GLOSSARY-MAP.md",
        ]);
        expect(
          evaluatePointers({ repoRoot: root, pointers, recorded: [] }),
        ).toEqual([]);
      }
    }
  });

  test("duplicate headings produce -1 and -2 anchors and refuse missing suffix", () => {
    withTempRepo((dir) => {
      writeFileSync(
        join(dir, "GUIDE.md"),
        [
          "# Guide",
          "",
          "## Setup",
          "First setup.",
          "",
          "## Setup",
          "Second setup.",
          "",
          "Links: [first](#setup) and [second](#setup-1).",
        ].join("\n"),
      );
      const guideTracked = createTrackedRepoIndex(["GUIDE.md"]);
      const goodPointers = pointersInText(
        dir,
        "GUIDE.md",
        readFileSync(join(dir, "GUIDE.md"), "utf8"),
        guideTracked,
      );
      expect(goodPointers.map((pointer) => pointer.target)).toEqual([
        "#setup",
        "#setup-1",
      ]);
      expect(
        evaluatePointers({
          repoRoot: dir,
          pointers: goodPointers,
          recorded: [],
        }),
      ).toEqual([]);

      const badPointers = pointersInText(
        dir,
        "GUIDE.md",
        "Bad third link: [third](#setup-2).",
        guideTracked,
      );
      const problems = evaluatePointers({
        repoRoot: dir,
        pointers: badPointers,
        recorded: [],
      });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(
        "GUIDE.md:1 #setup-2 has no heading anchor #setup-2.",
      );
      expect(problems[0]).toContain("Repair:");
    });
  });

  test("links starting with / resolve from the repository root", () => {
    const goodPointers = pointersInText(
      root,
      "docs/agents/domain.md",
      "Read [agents](/AGENTS.md#words).",
      repoTrackedIndex,
    );
    expect(goodPointers).toHaveLength(1);
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: goodPointers,
        recorded: [],
      }),
    ).toEqual([]);

    const badPointers = pointersInText(
      root,
      "docs/agents/domain.md",
      "Read [missing](/NOPE-ROOT.md).",
      repoTrackedIndex,
    );
    const problems = evaluatePointers({
      repoRoot: root,
      pointers: badPointers,
      recorded: [],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      "docs/agents/domain.md:1 /NOPE-ROOT.md does not exist.",
    );
    expect(problems[0]).toContain("Repair:");
  });
});
