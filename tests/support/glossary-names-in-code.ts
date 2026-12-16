import { readFileSync, realpathSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import {
  type TrackedRepoIndex,
  insideRoot,
  isRootFilePointer,
} from "./doc-pointer-rules.ts";
import {
  type DocPointerFailure,
  type RecordedDocPointerEntry,
  reconcileRecordedDocPointers,
  recordedDocPointersFile,
} from "./recorded-doc-pointers.ts";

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
  readonly rootFiles: readonly string[];
  readonly tokens: readonly string[];
};

export type CodeSearchIndex = {
  readonly baseTokens: ReadonlySet<string>;
  readonly tracked: readonly string[];
  readonly readFileTokens: (path: string) => ReadonlySet<string>;
};

type RowSearchContext = {
  readonly baseTokens: ReadonlySet<string>;
  readonly extraTokens: ReadonlySet<string>;
  readonly pathNames: ReadonlySet<string>;
};

export function readRepoText(repoRoot: string, path: string): string {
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

export function tokensInText(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const [token] of text.matchAll(wholeTokenPattern)) {
    tokens.add(token);
  }
  return tokens;
}

export function createCodeSearchIndex(
  repoRoot: string,
  tracked: readonly string[],
): CodeSearchIndex {
  const baseTokens = new Set<string>();
  const cache = new Map<string, ReadonlySet<string>>();
  const readFileTokens = (path: string): ReadonlySet<string> => {
    const cached = cache.get(path);
    if (cached !== undefined) return cached;
    const tokens = tokensInText(readRepoText(repoRoot, path));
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

function backtickTokensIn(text: string): readonly string[] {
  return [...text.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1] ?? "")
    .filter((token) => token !== "" && !/\s/.test(token));
}

export function namesInCodeRows(
  glossary: string,
  text: string,
  trackedIndex: TrackedRepoIndex,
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
    const pathCellTokens = backtickTokensIn(columns[2] ?? "");
    const symbolCellTokens = backtickTokensIn(columns.slice(3).join("|"));
    const tokens = [...pathCellTokens, ...symbolCellTokens];
    if (tokens.length === 0) continue;
    const paths = [
      ...pathCellTokens.filter((token) => pathToken.test(token)),
      ...symbolCellTokens.filter((token) => pathToken.test(token)),
    ];
    const rootFiles = pathCellTokens.filter(
      (token) =>
        !pathToken.test(token) && isRootFilePointer(token, trackedIndex),
    );
    rows.push({
      glossary,
      line: start + offset + 2,
      term,
      paths,
      rootFiles,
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

function pathExists(realRoot: string, token: string): boolean {
  if (token.includes("*")) {
    for (const match of new Bun.Glob(token).scanSync({ cwd: realRoot })) {
      if (match !== "") return true;
    }
    return false;
  }
  return (
    insideRoot(realRoot, resolve(realRoot, token.replace(/\/$/, ""))) !==
    undefined
  );
}

function checkToken(
  repoRoot: string,
  row: NamesInCodeRow,
  token: string,
  context: RowSearchContext,
): DocPointerFailure | undefined {
  const { glossary, line } = row;
  if (pathToken.test(token) || row.rootFiles.includes(token)) {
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

export function evaluateNamesInCode(options: {
  readonly repoRoot: string;
  readonly rows: readonly NamesInCodeRow[];
  readonly index: CodeSearchIndex;
  readonly recorded: readonly RecordedDocPointerEntry[];
}): readonly string[] {
  const realRoot = realpathSync(options.repoRoot);
  const findings: DocPointerFailure[] = [];
  for (const row of options.rows) {
    const context = rowSearchContextFor(row, options.index);
    for (const token of row.tokens) {
      const finding = checkToken(realRoot, row, token, context);
      if (finding !== undefined) findings.push(finding);
    }
  }
  return reconcileRecordedDocPointers({
    scope: "names-in-code",
    findings,
    recorded: options.recorded,
  });
}
