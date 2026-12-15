import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { glossaryFilesFor, mapFile } from "../scripts/glossary-map.ts";
import { readOptionalUtf8, trackedFiles } from "../scripts/glossary.ts";
import { root } from "./support/wiki.ts";

const namesInCodeHeading = /^##\s+Names in code\s*$/;
const pathToken =
  /^(?:\.agents|src|tests|scripts|examples|skills|docs|config|verify)\/\S*$/;
const symbolToken = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\*?$/;
const kebabToken = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const codeFile =
  /^(?:src|scripts|tests|examples|skills|verify)\/.*\.(?:ts|json|md)$|^(?:package\.json|recorded-surface\.json)$/;
const recordedFile = "tests/recorded-doc-pointers.json";

const recordedEntrySchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  targets: z.array(z.string().min(1)).min(1),
  scopes: z.array(z.enum(["names-in-code", "agent-doc-pointers"])).min(1),
  reason: z.string().min(1),
});

const recordedFileSchema = z.object({
  entries: z.array(recordedEntrySchema),
});

type RecordedEntry = z.infer<typeof recordedEntrySchema>;

type NamesInCodeCell = {
  readonly glossary: string;
  readonly line: number;
  readonly token: string;
};

type NamesInCodeFinding = {
  readonly file: string;
  readonly line: number;
  readonly token: string;
  readonly message: string;
};

function readText(repoRoot: string, path: string): string {
  return readFileSync(join(repoRoot, path), "utf8");
}

function readRecordedEntries(repoRoot: string): readonly RecordedEntry[] {
  const parsed = recordedFileSchema.parse(
    JSON.parse(readText(repoRoot, recordedFile)),
  );
  return parsed.entries.filter((entry) =>
    entry.scopes.includes("names-in-code"),
  );
}

function namesInCodeTokens(glossary: string, text: string): NamesInCodeCell[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => namesInCodeHeading.test(line));
  if (start === -1) return [];
  const cells: NamesInCodeCell[] = [];
  for (const [offset, line] of lines.slice(start + 1).entries()) {
    if (/^#{1,2}\s/.test(line)) break;
    if (!/^\s*\|/.test(line)) continue;
    const pathAndSymbolCells = line.split("|").slice(2).join("|");
    for (const [, token = ""] of pathAndSymbolCells.matchAll(/`([^`]+)`/g))
      if (!/\s/.test(token))
        cells.push({ glossary, line: start + offset + 2, token });
  }
  return cells;
}

function codeWordsIn(texts: readonly string[]): ReadonlySet<string> {
  const words = new Set<string>();
  for (const text of texts)
    for (const [word] of text.matchAll(/[A-Za-z_$][\w$-]*/g)) {
      words.add(word);
      for (const part of word.split("-")) words.add(part);
    }
  return words;
}

function symbolExists(token: string, words: ReadonlySet<string>): boolean {
  if (token.endsWith("*")) {
    const prefix = token.slice(0, -1);
    return [...words].some((word) => word.startsWith(prefix));
  }
  return token.split(".").every((part) => words.has(part));
}

function pathExists(repoRoot: string, token: string): boolean {
  if (token.includes("*")) {
    for (const match of new Bun.Glob(token).scanSync({ cwd: repoRoot })) {
      if (match !== "") return true;
    }
    return false;
  }
  return existsSync(join(repoRoot, token.replace(/\/$/, "")));
}

function checkCell(
  repoRoot: string,
  cell: NamesInCodeCell,
  words: ReadonlySet<string>,
  codeText: string,
): NamesInCodeFinding | undefined {
  const { glossary, line, token } = cell;
  if (pathToken.test(token)) {
    return pathExists(repoRoot, token)
      ? undefined
      : {
          file: glossary,
          line,
          token,
          message: `${glossary}:${String(line)} names path ${token} under "Names in code", and it does not exist. Repair: correct the path, or move the row out of the table until the code exists.`,
        };
  }
  if (kebabToken.test(token)) {
    return codeText.includes(token)
      ? undefined
      : {
          file: glossary,
          line,
          token,
          message: `${glossary}:${String(line)} names ${token} under "Names in code", and no code file holds it. Repair: correct the name, or remove it from the row.`,
        };
  }
  if (symbolToken.test(token)) {
    return symbolExists(token, words)
      ? undefined
      : {
          file: glossary,
          line,
          token,
          message: `${glossary}:${String(line)} names symbol ${token} under "Names in code", and no code file declares or uses it. Repair: correct the name, or remove it from the row.`,
        };
  }
  return undefined;
}

function findingKey(file: string, line: number, token: string): string {
  return `${file}:${String(line)}:${token}`;
}

function recordedKeySet(
  entries: readonly RecordedEntry[],
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const entry of entries) {
    for (const target of entry.targets) {
      keys.add(findingKey(entry.file, entry.line, target));
    }
  }
  return keys;
}

function staleRecordedProblems(
  entries: readonly RecordedEntry[],
  findingKeys: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  for (const entry of entries) {
    for (const target of entry.targets) {
      if (!findingKeys.has(findingKey(entry.file, entry.line, target))) {
        problems.push(
          `${entry.file}:${String(entry.line)} recorded miss ${target} no longer fails in names-in-code. Repair: remove ${target} from ${recordedFile}.`,
        );
      }
    }
  }
  return problems;
}

function evaluateNamesInCode(options: {
  readonly repoRoot: string;
  readonly cells: readonly NamesInCodeCell[];
  readonly words: ReadonlySet<string>;
  readonly codeText: string;
  readonly recorded: readonly RecordedEntry[];
}): readonly string[] {
  const findings = options.cells.flatMap((cell) => {
    const finding = checkCell(
      options.repoRoot,
      cell,
      options.words,
      options.codeText,
    );
    return finding === undefined ? [] : [finding];
  });
  const recordedKeys = recordedKeySet(options.recorded);
  const findingKeys = new Set(
    findings.map((finding) =>
      findingKey(finding.file, finding.line, finding.token),
    ),
  );
  const unrecorded = findings
    .filter(
      (finding) =>
        !recordedKeys.has(
          findingKey(finding.file, finding.line, finding.token),
        ),
    )
    .map((finding) => finding.message);
  return [
    ...unrecorded,
    ...staleRecordedProblems(options.recorded, findingKeys),
  ];
}

describe("glossary Names in code", () => {
  test("every path and symbol a Names in code table names exists in code, apart from active recorded misses", () => {
    const glossaries = [
      mapFile,
      ...glossaryFilesFor((path) => readOptionalUtf8(join(root, path))),
    ];
    const cells = glossaries.flatMap((path) =>
      namesInCodeTokens(path, readText(root, path)),
    );
    const texts = trackedFiles(root)
      .filter((path) => path !== recordedFile && codeFile.test(path))
      .map((path) => readText(root, path));
    const words = codeWordsIn(texts);
    const codeText = texts.join("\n");
    const recorded = readRecordedEntries(root);
    expect(cells.length).toBeGreaterThan(1000);
    expect(
      evaluateNamesInCode({
        repoRoot: root,
        cells,
        words,
        codeText,
        recorded,
      }),
    ).toEqual([]);
  });

  test("positive control: Note contract row resolves its path and BaseFieldFinding symbol", () => {
    const mapCells = namesInCodeTokens(mapFile, readText(root, mapFile)).filter(
      (cell) => cell.line === 91,
    );
    const noteContractText = readText(root, "src/note-contract/rules.ts");
    const headerContractText = readText(
      root,
      "src/note-contract/header/rules.ts",
    );
    const texts = [noteContractText, headerContractText];
    expect(mapCells.map((cell) => cell.token)).toContain("BaseFieldFinding");
    expect(
      evaluateNamesInCode({
        repoRoot: root,
        cells: mapCells,
        words: codeWordsIn(texts),
        codeText: texts.join("\n"),
        recorded: [],
      }),
    ).toEqual([]);
  });

  test("class check: refuses missing paths, missing symbols, missing kebab names, and stale recorded entries while accepting globs and wildcards", () => {
    const sampleCode =
      'export type SampleValue = "created-missing"; export const samplePrefixOne = { entry: 1 };';
    const words = codeWordsIn([sampleCode]);
    const validTable = [
      "## Names in code",
      "| Term | Folder or file | Symbols, routes and causes |",
      "| --- | --- | --- |",
      "| Good | `src/note-contract/`, `src/note-contract/*.ts` | `SampleValue`, `samplePrefix*`, `samplePrefixOne.entry`, `created-missing` |",
    ].join("\n");
    expect(
      evaluateNamesInCode({
        repoRoot: root,
        cells: namesInCodeTokens("docs/sample/GLOSSARY.md", validTable),
        words,
        codeText: sampleCode,
        recorded: [],
      }),
    ).toEqual([]);

    const badCases = [
      {
        cell: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 10,
          token: "src/missing-folder/rules.ts",
        },
        expected:
          'docs/sample/GLOSSARY.md:10 names path src/missing-folder/rules.ts under "Names in code"',
      },
      {
        cell: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 11,
          token: "src/note-contract/no-such-*.ts",
        },
        expected:
          'docs/sample/GLOSSARY.md:11 names path src/note-contract/no-such-*.ts under "Names in code"',
      },
      {
        cell: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 12,
          token: "MissingSymbol",
        },
        expected:
          'docs/sample/GLOSSARY.md:12 names symbol MissingSymbol under "Names in code"',
      },
      {
        cell: {
          glossary: "docs/sample/GLOSSARY.md",
          line: 13,
          token: "missing-kebab-kind",
        },
        expected:
          'docs/sample/GLOSSARY.md:13 names missing-kebab-kind under "Names in code"',
      },
    ];
    for (const badCase of badCases) {
      const problems = evaluateNamesInCode({
        repoRoot: root,
        cells: [badCase.cell],
        words,
        codeText: sampleCode,
        recorded: [],
      });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(badCase.expected);
      expect(problems[0]).toContain("Repair:");
    }

    const staleProblems = evaluateNamesInCode({
      repoRoot: root,
      cells: [],
      words,
      codeText: sampleCode,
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
      "docs/sample/GLOSSARY.md:20 recorded miss SampleValue no longer fails in names-in-code.",
    );
    expect(staleProblems[0]).toContain("Repair:");
  });
});
