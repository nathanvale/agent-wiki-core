import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";

const leadingGroupOrSpacePattern =
  /^(?:\(\?:|\(|(?:\\s|\[ \\t\]|\[\\t \]| )(?:[*+?]|\{\d+(?:,\d*)?\})?)+/;

const markdownReaderBodyPatterns: readonly RegExp[] = [
  /^#(?:#|\{|\[| |\+|\\s)/,
  /^(?:`\{3|~\{3|```|~~~)/,
  /^---/,
];

const zoneFreeDateMethodNames = new Set<string>([
  "getFullYear",
  "getMonth",
  "getDate",
  "getDay",
  "getHours",
  "getMinutes",
  "getTimezoneOffset",
]);

const fsModules = new Set<string>([
  "node:fs",
  "node:fs/promises",
  "fs",
  "fs/promises",
]);

const writeCapableFsImports = new Set<string>([
  "appendFile",
  "appendFileSync",
  "chmod",
  "chmodSync",
  "chown",
  "chownSync",
  "copyFile",
  "copyFileSync",
  "cp",
  "cpSync",
  "createWriteStream",
  "fchmod",
  "fchmodSync",
  "fchown",
  "fchownSync",
  "fdatasync",
  "fdatasyncSync",
  "fsync",
  "fsyncSync",
  "ftruncate",
  "ftruncateSync",
  "futimes",
  "futimesSync",
  "lchmod",
  "lchmodSync",
  "lchown",
  "lchownSync",
  "link",
  "linkSync",
  "lutimes",
  "lutimesSync",
  "mkdir",
  "mkdirSync",
  "mkdtemp",
  "mkdtempSync",
  "rename",
  "renameSync",
  "rm",
  "rmSync",
  "rmdir",
  "rmdirSync",
  "symlink",
  "symlinkSync",
  "truncate",
  "truncateSync",
  "unlink",
  "unlinkSync",
  "utimes",
  "utimesSync",
  "write",
  "writeFile",
  "writeFileSync",
  "writeSync",
  "writev",
  "writevSync",
]);

const writeOpenFlagPattern =
  /\b(?:O_WRONLY|O_RDWR|O_CREAT|O_TRUNC|O_APPEND)\b|["'][wa+]/;

const refusalNamePattern = /^[A-Z][A-Za-z0-9_]*Refusal$/;

export function sortedUnique(lines: Iterable<number>): number[] {
  return [...new Set(lines)].toSorted((left, right) => left - right);
}

function stripLeadingGroupsAndSpace(text: string): string {
  return text.replace(leadingGroupOrSpacePattern, "");
}

function regexPatternBody(
  node: ts.Node,
  sourceFile: ts.SourceFile,
): string | null {
  if (ts.isRegularExpressionLiteral(node)) {
    const literal = node.getText(sourceFile);
    const lastSlash = literal.lastIndexOf("/");
    return lastSlash > 0 ? literal.slice(1, lastSlash) : null;
  }
  if (
    (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "RegExp"
  ) {
    const firstArg = node.arguments?.[0];
    if (
      firstArg !== undefined &&
      (ts.isStringLiteral(firstArg) ||
        ts.isNoSubstitutionTemplateLiteral(firstArg))
    ) {
      return firstArg.text;
    }
  }
  return null;
}

function isMarkdownReaderPattern(body: string): boolean {
  if (!body.startsWith("^")) return false;
  const normalized = stripLeadingGroupsAndSpace(body.slice(1));
  if (markdownReaderBodyPatterns.some((pattern) => pattern.test(normalized))) {
    return true;
  }
  if (!normalized.startsWith(">")) return false;
  return stripLeadingGroupsAndSpace(normalized.slice(1)).startsWith("\\[!");
}

export function findMarkdownReaderLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    const body = regexPatternBody(node, sourceFile);
    if (body !== null && isMarkdownReaderPattern(body)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

export function findUnboundCatchLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCatchClause(node) && node.variableDeclaration === undefined) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

function expressionContainsRepairText(node: ts.Node): boolean {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    (node.expression.text === "refusalLine" ||
      node.expression.text === "repairLine")
  ) {
    return true;
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text.includes("Repair:");
  }
  if (ts.isTemplateExpression(node)) {
    if (node.head.text.includes("Repair:")) return true;
    return node.templateSpans.some(
      (span) =>
        span.literal.text.includes("Repair:") ||
        expressionContainsRepairText(span.expression),
    );
  }
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && expressionContainsRepairText(child)) {
      found = true;
    }
  });
  return found;
}

function forwardsRefusalMessage(args: readonly ts.Expression[]): boolean {
  const lastArg = args[args.length - 1];
  return (
    lastArg !== undefined &&
    ts.isPropertyAccessExpression(lastArg) &&
    lastArg.name.text === "message"
  );
}

export function findRefusalWithoutRepairLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      refusalNamePattern.test(node.expression.text)
    ) {
      const args = node.arguments ?? [];
      const lastArg = args[args.length - 1];
      const hasRepair =
        lastArg !== undefined && expressionContainsRepairText(lastArg);
      if (!hasRepair && !forwardsRefusalMessage(args)) {
        lines.push(lineNumberOf(sourceFile, node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

export function findZoneFreeDateLines(
  file: string,
  text: string,
): readonly number[] {
  if (file.startsWith("src/shared/local-day/")) return [];
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const methodName = node.expression.name.text;
      if (zoneFreeDateMethodNames.has(methodName)) {
        lines.push(lineNumberOf(sourceFile, node));
      } else if (
        methodName === "slice" &&
        ts.isCallExpression(node.expression.expression) &&
        ts.isPropertyAccessExpression(node.expression.expression.expression) &&
        node.expression.expression.expression.name.text === "toISOString"
      ) {
        lines.push(lineNumberOf(sourceFile, node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

export function findDualBlockOrderLines(
  file: string,
  text: string,
): readonly number[] {
  if (
    file.startsWith("src/note-surface/") ||
    file.startsWith("src/note-surface-kit/")
  ) {
    return [];
  }
  const sourceFile = parseTsSource(file, text);
  let hasBlocks = false;
  const unmarkedLines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node)) {
      if (node.name.text === "blocks") {
        hasBlocks = true;
      } else if (node.name.text === "unmarkedBlocks") {
        unmarkedLines.push(lineNumberOf(sourceFile, node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return hasBlocks ? sortedUnique(unmarkedLines) : [];
}

export function fsValueImportClause(
  statement: ts.ImportDeclaration,
): ts.ImportClause | undefined {
  if (
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    !fsModules.has(statement.moduleSpecifier.text)
  ) {
    return undefined;
  }
  const clause = statement.importClause;
  return clause === undefined || clause.isTypeOnly ? undefined : clause;
}

function collectWriteFsImportLines(
  sourceFile: ts.SourceFile,
  statement: ts.ImportDeclaration,
  openBindings: Set<string>,
): number[] {
  const clause = fsValueImportClause(statement);
  if (clause === undefined) return [];
  const lines: number[] = [];
  if (clause.name !== undefined) {
    lines.push(lineNumberOf(sourceFile, clause.name));
  }
  const bindings = clause.namedBindings;
  if (bindings === undefined) return lines;
  if (ts.isNamespaceImport(bindings)) {
    lines.push(lineNumberOf(sourceFile, bindings));
    return lines;
  }
  for (const element of bindings.elements) {
    if (element.isTypeOnly) continue;
    const importedName = element.propertyName?.text ?? element.name.text;
    if (writeCapableFsImports.has(importedName)) {
      lines.push(lineNumberOf(sourceFile, element));
    } else if (importedName === "open" || importedName === "openSync") {
      openBindings.add(element.name.text);
    }
  }
  return lines;
}

export function findUnrootedWriteLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const openBindings = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      lines.push(
        ...collectWriteFsImportLines(sourceFile, statement, openBindings),
      );
    }
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Bun" &&
      node.name.text === "write"
    ) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      openBindings.has(node.expression.text) &&
      node.arguments.length >= 2
    ) {
      const flagArg = node.arguments[1];
      if (
        flagArg !== undefined &&
        writeOpenFlagPattern.test(flagArg.getText(sourceFile))
      ) {
        lines.push(lineNumberOf(sourceFile, node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}
