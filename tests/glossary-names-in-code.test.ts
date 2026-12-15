import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { glossaryFilesFor, mapFile } from "../scripts/glossary-map.ts";
import { readOptionalUtf8, trackedFiles } from "../scripts/glossary.ts";
import {
  type DocPointerFailure,
  type RecordedDocPointerEntry,
  readRecordedDocPointers,
  reconcileRecordedDocPointers,
  recordedDocPointersFile,
} from "./support/recorded-doc-pointers.ts";
import { root } from "./support/wiki.ts";

const namesInCodeHeading = /^##\s+Names in code\s*$/;
const pathToken =
  /^(?:\.agents|src|tests|scripts|examples|skills|docs|config|verify)\/\S*$/;
const symbolToken = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\*?$/;
const kebabToken = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const wholeTokenPattern = /[A-Za-z0-9_-]+/g;

type NamesInCodeRow = {
  readonly glossary: string;
  readonly line: number;
  readonly term: string;
  readonly paths: readonly string[];
  readonly tokens: readonly string[];
};

type CodeSearchIndex = {
  readonly baseTokens: ReadonlySet<string>;
  readonly tracked: readonly string[];
  readonly readFileTokens: (path: string) => ReadonlySet<string>;
};

type RowSearchContext = {
  readonly baseTokens: ReadonlySet<string>;
  readonly extraTokens: ReadonlySet<string>;
  readonly pathNames: ReadonlySet<string>;
};

function readText(repoRoot: string, path: string): string {
  return readFileSync(join(repoRoot, path), "utf8");
}

function isAllowedCodeFile(path: string): boolean {
  if (path === recordedDocPointersFile) return false;
  if (path.startsWith(".review/")) return false;
  if (path.endsWith(".md")) return false;
  return true;
}

function isBaseCodeFile(path: string): boolean {
  return (
    isAllowedCodeFile(path) &&
    (path.startsWith("src/") || path.startsWith("scripts/"))
  );
}

function tokensInText(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const [token] of text.matchAll(wholeTokenPattern)) {
    tokens.add(token);
  }
  return tokens;
}

function createCodeSearchIndex(
  repoRoot: string,
  tracked: readonly string[],
): CodeSearchIndex {
  const baseTokens = new Set<string>();
  const cache = new Map<string, ReadonlySet<string>>();
  const readFileTokens = (path: string): ReadonlySet<string> => {
    const cached = cache.get(path);
    if (cached !== undefined) return cached;
    const tokens = tokensInText(readText(repoRoot, path));
    cache.set(path, tokens);
    return tokens;
  };
  for (const path of tracked) {
    if (!isBaseCodeFile(path)) continue;
    for (const token of readFileTokens(path)) {
      baseTokens.add(token);
    }
  }
  return { baseTokens, tracked, readFileTokens };
}

function namesInCodeRows(
  glossary: string,
  text: string,
): readonly NamesInCodeRow[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => namesInCodeHeading.test(line));
  if (start === -1) return [];
  const rows: NamesInCodeRow[] = [];
  for (const [offset, line] of lines.slice(start + 1).entries()) {
    if (/^#{1,2}\s/.test(line)) break;
    if (!/^\s*\|/.test(line)) continue;
    const columns = line.split("|");
    const term = (columns[1] ?? "").trim();
    const pathAndSymbolCells = columns.slice(2).join("|");
    const tokens = [...pathAndSymbolCells.matchAll(/`([^`]+)`/g)]
      .map((match) => match[1] ?? "")
      .filter((token) => token !== "" && !/\s/.test(token));
    if (tokens.length === 0) continue;
    rows.push({
      glossary,
      line: start + offset + 2,
      term,
      paths: tokens.filter((token) => pathToken.test(token)),
      tokens,
    });
  }
  return rows;
}

function filesUnderRowPath(
  rowPath: string,
  tracked: readonly string[],
): readonly string[] {
  if (rowPath.includes("*")) {
    const glob = new Bun.Glob(rowPath);
    return tracked.filter((file) => glob.match(file));
  }
  const clean = rowPath.replace(/\/$/, "");
  return tracked.filter(
    (file) => file === clean || file.startsWith(`${clean}/`),
  );
}

function addPathSegmentNames(names: Set<string>, segment: string): void {
  names.add(segment);
  const ext = extname(segment);
  if (ext !== "") names.add(segment.slice(0, -ext.length));
}

function relativeSegmentsFor(rowPath: string, file: string): readonly string[] {
  const clean = rowPath.replace(/\/$/, "");
  const rest =
    !clean.includes("*") && file.startsWith(`${clean}/`)
      ? file.slice(clean.length + 1)
      : file;
  return rest.split("/");
}

function addRowPathContext(options: {
  readonly rowPath: string;
  readonly index: CodeSearchIndex;
  readonly extraTokens: Set<string>;
  readonly pathNames: Set<string>;
}): void {
  const clean = options.rowPath.replace(/\/$/, "");
  if (!clean.includes("*")) {
    addPathSegmentNames(options.pathNames, basename(clean));
  }
  for (const file of filesUnderRowPath(
    options.rowPath,
    options.index.tracked,
  )) {
    for (const segment of relativeSegmentsFor(options.rowPath, file)) {
      addPathSegmentNames(options.pathNames, segment);
    }
    if (!isAllowedCodeFile(file) || isBaseCodeFile(file)) continue;
    for (const token of options.index.readFileTokens(file)) {
      options.extraTokens.add(token);
    }
  }
}

function rowSearchContextFor(
  row: NamesInCodeRow,
  index: CodeSearchIndex,
): RowSearchContext {
  const extraTokens = new Set<string>();
  const pathNames = new Set<string>();
  for (const rowPath of row.paths) {
    addRowPathContext({ rowPath, index, extraTokens, pathNames });
  }
  return { baseTokens: index.baseTokens, extraTokens, pathNames };
}

function hasWholeToken(token: string, context: RowSearchContext): boolean {
  return context.baseTokens.has(token) || context.extraTokens.has(token);
}

function hasTokenPrefix(prefix: string, context: RowSearchContext): boolean {
  for (const token of context.baseTokens) {
    if (token.startsWith(prefix)) return true;
  }
  for (const token of context.extraTokens) {
    if (token.startsWith(prefix)) return true;
  }
  return false;
}

function symbolExists(token: string, context: RowSearchContext): boolean {
  if (token.endsWith("*")) {
    return hasTokenPrefix(token.slice(0, -1), context);
  }
  return token.split(".").every((part) => hasWholeToken(part, context));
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

function checkToken(
  repoRoot: string,
  row: NamesInCodeRow,
  token: string,
  context: RowSearchContext,
): DocPointerFailure | undefined {
  const { glossary, line } = row;
  if (pathToken.test(token)) {
    return pathExists(repoRoot, token)
      ? undefined
      : {
          file: glossary,
          line,
          target: token,
          message: `${glossary}:${String(line)} names path ${token} under "Names in code", and it does not exist. Repair: correct the path, or move the row out of the table until the code exists.`,
        };
  }
  if (kebabToken.test(token)) {
    return hasWholeToken(token, context) || context.pathNames.has(token)
      ? undefined
      : {
          file: glossary,
          line,
          target: token,
          message: `${glossary}:${String(line)} names ${token} under "Names in code", and no code file holds it. Repair: correct the name, or remove it from the row.`,
        };
  }
  if (symbolToken.test(token)) {
    return symbolExists(token, context)
      ? undefined
      : {
          file: glossary,
          line,
          target: token,
          message: `${glossary}:${String(line)} names symbol ${token} under "Names in code", and no code file declares or uses it. Repair: correct the name, or remove it from the row.`,
        };
  }
  return undefined;
}

function evaluateNamesInCode(options: {
  readonly repoRoot: string;
  readonly rows: readonly NamesInCodeRow[];
  readonly index: CodeSearchIndex;
  readonly recorded: readonly RecordedDocPointerEntry[];
}): readonly string[] {
  const findings: DocPointerFailure[] = [];
  for (const row of options.rows) {
    const context = rowSearchContextFor(row, options.index);
    for (const token of row.tokens) {
      const finding = checkToken(options.repoRoot, row, token, context);
      if (finding !== undefined) findings.push(finding);
    }
  }
  return reconcileRecordedDocPointers({
    scope: "names-in-code",
    findings,
    recorded: options.recorded,
  });
}

describe("glossary Names in code", () => {
  const repoTracked = trackedFiles(root);
  const repoIndex = createCodeSearchIndex(root, repoTracked);

  test("every path and symbol a Names in code table names exists in code, apart from active recorded misses", () => {
    const glossaries = [
      mapFile,
      ...glossaryFilesFor((path) => readOptionalUtf8(join(root, path))),
    ];
    const rows = glossaries.flatMap((path) =>
      namesInCodeRows(path, readText(root, path)),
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
      readText(root, mapFile),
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
      rows: namesInCodeRows("GLOSSARY-MAP.md", seededTable),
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
        rows: namesInCodeRows("GLOSSARY-MAP.md", testRowTable),
        index: repoIndex,
        recorded: [],
      }),
    ).toEqual([]);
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
        rows: namesInCodeRows("docs/sample/GLOSSARY.md", validTable),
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
});
