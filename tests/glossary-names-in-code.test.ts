import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { glossaryFilesFor, mapFile } from "../scripts/glossary-map.ts";
import { readOptionalUtf8, trackedFiles } from "../scripts/glossary.ts";
import { createTrackedRepoIndex } from "./support/doc-pointer-rules.ts";
import {
  type CodeSearchIndex,
  createCodeSearchIndex,
  evaluateNamesInCode,
  namesInCodeRows,
  readRepoText,
  tokensInText,
} from "./support/glossary-names-in-code.ts";
import { readRecordedDocPointers } from "./support/recorded-doc-pointers.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

describe("glossary Names in code", () => {
  const repoTracked = trackedFiles(root);
  const repoTrackedIndex = createTrackedRepoIndex(repoTracked);
  const repoIndex = createCodeSearchIndex(root, repoTracked);

  test("every path and symbol a Names in code table names exists in code, apart from active recorded misses", () => {
    const glossaries = [
      mapFile,
      ...glossaryFilesFor((path) => readOptionalUtf8(join(root, path))),
    ];
    const rows = glossaries.flatMap((path) =>
      namesInCodeRows(path, readRepoText(root, path), repoTrackedIndex),
    );
    const tokenCount = rows.reduce((sum, row) => sum + row.tokens.length, 0);
    const recorded = readRecordedDocPointers(root, "names-in-code");
    expect(tokenCount).toBeGreaterThan(1000);
    expect(
      evaluateNamesInCode({
        repoRoot: root,
        rows,
        index: repoIndex,
        recorded,
      }),
    ).toEqual([]);
  });

  test("positive control: Note contract row resolves its path and BaseFieldFinding symbol", () => {
    const noteContractRows = namesInCodeRows(
      mapFile,
      readRepoText(root, mapFile),
      repoTrackedIndex,
    ).filter((row) => row.term === "Note contract");
    expect(noteContractRows).toHaveLength(1);
    expect(noteContractRows[0]?.tokens).toContain("BaseFieldFinding");
    expect(
      evaluateNamesInCode({
        repoRoot: root,
        rows: noteContractRows,
        index: repoIndex,
        recorded: [],
      }),
    ).toEqual([]);
  });

  test("scoping control: refuses test-only symbols, own negative fixtures, and kebab or symbol prefixes on a src/ row", () => {
    const seededTable = [
      "## Names in code",
      "| Term | Folder or file | Symbols, routes and causes |",
      "| --- | --- | --- |",
      "| Note contract | `src/note-contract/` | `SampleValue`, `MissingSymbol`, `missing-kebab-kind`, `created-miss`, `BaseField` |",
    ].join("\n");
    const problems = evaluateNamesInCode({
      repoRoot: root,
      rows: namesInCodeRows("GLOSSARY-MAP.md", seededTable, repoTrackedIndex),
      index: repoIndex,
      recorded: [],
    });
    expect(problems).toHaveLength(5);
    expect(problems[0]).toContain("SampleValue");
    expect(problems[1]).toContain("MissingSymbol");
    expect(problems[2]).toContain("missing-kebab-kind");
    expect(problems[3]).toContain("created-miss");
    expect(problems[4]).toContain("BaseField");

    const testRowTable = [
      "## Names in code",
      "| Term | Folder or file | Symbols, routes and causes |",
      "| --- | --- | --- |",
      "| Test fixture | `tests/glossary-names-in-code.test.ts` | `SampleValue` |",
    ].join("\n");
    expect(
      evaluateNamesInCode({
        repoRoot: root,
        rows: namesInCodeRows(
          "GLOSSARY-MAP.md",
          testRowTable,
          repoTrackedIndex,
        ),
        index: repoIndex,
        recorded: [],
      }),
    ).toEqual([]);
  });

  test("checks root files in Names in code path cells", () => {
    const validRootTable = [
      "## Names in code",
      "| Term | Folder or file | Symbols, routes and causes |",
      "| --- | --- | --- |",
      "| Public surface | `recorded-surface.json` |  |",
    ].join("\n");
    const validRows = namesInCodeRows(
      "GLOSSARY-MAP.md",
      validRootTable,
      repoTrackedIndex,
    );
    expect(validRows[0]?.paths).toEqual([]);
    expect(validRows[0]?.rootFiles).toEqual(["recorded-surface.json"]);
    expect(
      evaluateNamesInCode({
        repoRoot: root,
        rows: validRows,
        index: repoIndex,
        recorded: [],
      }),
    ).toEqual([]);

    const missingRootTable = [
      "## Names in code",
      "| Term | Folder or file | Symbols, routes and causes |",
      "| --- | --- | --- |",
      "| Public surface | `recorded-surfae.json` |  |",
    ].join("\n");
    const problems = evaluateNamesInCode({
      repoRoot: root,
      rows: namesInCodeRows(
        "GLOSSARY-MAP.md",
        missingRootTable,
        repoTrackedIndex,
      ),
      index: repoIndex,
      recorded: [],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      'GLOSSARY-MAP.md:4 names path recorded-surfae.json under "Names in code"',
    );
    expect(problems[0]).toContain("Repair:");

    const rootSymbolTable = [
      "## Names in code",
      "| Term | Folder or file | Symbols, routes and causes |",
      "| --- | --- | --- |",
      "| Package | `package.json` | `license` |",
    ].join("\n");
    const symbolProblems = evaluateNamesInCode({
      repoRoot: root,
      rows: namesInCodeRows(
        "GLOSSARY-MAP.md",
        rootSymbolTable,
        repoTrackedIndex,
      ),
      index: repoIndex,
      recorded: [],
    });
    expect(symbolProblems).toHaveLength(1);
    expect(symbolProblems[0]).toContain(
      'GLOSSARY-MAP.md:4 names symbol license under "Names in code"',
    );
    expect(symbolProblems[0]).toContain("Repair:");
  });

  test("class check: refuses missing paths, missing symbols, missing kebab names, kebab prefixes, and stale recorded entries while accepting globs, wildcards, and row folder names", () => {
    const sampleCode =
      'export type SampleValue = "created-missing"; export const samplePrefixOne = { entry: 1 };';
    const sampleIndex: CodeSearchIndex = {
      baseTokens: tokensInText(sampleCode),
      tracked: ["src/note-contract/rules.ts"],
      readFileTokens: () => new Set(),
    };
    const validTable = [
      "## Names in code",
      "| Term | Folder or file | Symbols, routes and causes |",
      "| --- | --- | --- |",
      "| Good | `src/note-contract/`, `src/note-contract/*.ts` | `SampleValue`, `samplePrefix*`, `samplePrefixOne.entry`, `created-missing`, `note-contract` |",
    ].join("\n");
    expect(
      evaluateNamesInCode({
        repoRoot: root,
        rows: namesInCodeRows(
          "docs/sample/GLOSSARY.md",
          validTable,
          repoTrackedIndex,
        ),
        index: sampleIndex,
        recorded: [],
      }),
    ).toEqual([]);

    const badCases = [
      {
        row: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 10,
          term: "Bad path",
          paths: ["src/missing-folder/rules.ts"],
          rootFiles: [],
          tokens: ["src/missing-folder/rules.ts"],
        },
        expected:
          'docs/sample/GLOSSARY.md:10 names path src/missing-folder/rules.ts under "Names in code"',
      },
      {
        row: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 11,
          term: "Bad glob",
          paths: ["src/note-contract/no-such-*.ts"],
          rootFiles: [],
          tokens: ["src/note-contract/no-such-*.ts"],
        },
        expected:
          'docs/sample/GLOSSARY.md:11 names path src/note-contract/no-such-*.ts under "Names in code"',
      },
      {
        row: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 12,
          term: "Bad symbol",
          paths: ["src/note-contract/"],
          rootFiles: [],
          tokens: ["MissingSymbol"],
        },
        expected:
          'docs/sample/GLOSSARY.md:12 names symbol MissingSymbol under "Names in code"',
      },
      {
        row: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 13,
          term: "Bad kebab",
          paths: ["src/note-contract/"],
          rootFiles: [],
          tokens: ["missing-kebab-kind"],
        },
        expected:
          'docs/sample/GLOSSARY.md:13 names missing-kebab-kind under "Names in code"',
      },
      {
        row: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 14,
          term: "Kebab prefix",
          paths: ["src/note-contract/"],
          rootFiles: [],
          tokens: ["created-miss"],
        },
        expected:
          'docs/sample/GLOSSARY.md:14 names created-miss under "Names in code"',
      },
    ];
    for (const badCase of badCases) {
      const problems = evaluateNamesInCode({
        repoRoot: root,
        rows: [badCase.row],
        index: sampleIndex,
        recorded: [],
      });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(badCase.expected);
      expect(problems[0]).toContain("Repair:");
    }

    const staleProblems = evaluateNamesInCode({
      repoRoot: root,
      rows: [],
      index: sampleIndex,
      recorded: [
        {
          file: "docs/sample/GLOSSARY.md",
          line: 20,
          targets: ["SampleValue"],
          scopes: ["names-in-code"],
          reason: "repaired miss",
        },
      ],
    });
    expect(staleProblems).toHaveLength(1);
    expect(staleProblems[0]).toContain(
      "docs/sample/GLOSSARY.md:20 recorded miss SampleValue no longer matches in names-in-code (removed, repaired or moved).",
    );
    expect(staleProblems[0]).toContain("Repair: update or delete");
  });

  test("refuses literal row paths that escape the repository root even when the target exists outside", () => {
    const outer = testFolder("wcore-481b-escape-");
    try {
      const repoDir = join(outer, "repo");
      mkdirSync(join(repoDir, "src"), { recursive: true });
      writeFileSync(join(outer, "escape.ts"), "export const escaped = 1;\n");
      const emptyIndex: CodeSearchIndex = {
        baseTokens: new Set(),
        tracked: [],
        readFileTokens: () => new Set(),
      };
      const problems = evaluateNamesInCode({
        repoRoot: repoDir,
        rows: [
          {
            glossary: "GLOSSARY-MAP.md",
            line: 10,
            term: "Escape",
            paths: ["src/../../escape.ts"],
            rootFiles: [],
            tokens: ["src/../../escape.ts"],
          },
        ],
        index: emptyIndex,
        recorded: [],
      });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(
        'GLOSSARY-MAP.md:10 names path src/../../escape.ts under "Names in code", and it does not exist.',
      );
      expect(problems[0]).toContain("Repair:");
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });
});
