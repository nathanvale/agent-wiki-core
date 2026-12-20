import { posix } from "node:path";
import ts from "typescript";

const obsidianProgram = "obsidian";
export const obsidianDoorPath = "tests/support/obsidian-cli.ts";
export const scannedRoots = ["src", "scripts", "tests", "examples"] as const;

const commandObjectRunners: ReadonlySet<string> = new Set([
  "runProcess",
  "startProcess",
  "captureProcess",
  "runChild",
]);

const commandArrayRunners: ReadonlySet<string> = new Set([
  "startChild",
  "runChildAndWait",
  "runWithOwnTools",
  "startChildSession",
]);

const spawnLikeRunners: ReadonlySet<string> = new Set(["spawn", "spawnSync"]);
const execFileRunners: ReadonlySet<string> = new Set([
  "execFile",
  "execFileSync",
]);
const execShellRunners: ReadonlySet<string> = new Set(["exec", "execSync"]);

export type ObsidianProcessCallRefusal = {
  readonly filePath: string;
  readonly line: number;
  readonly callForm: string;
  readonly message: string;
};

type CalleeName = {
  readonly objectName: string | undefined;
  readonly name: string;
};

function normalizeRepoPath(filePath: string): string {
  return filePath.replaceAll("\\", "/").replace(/^\.\//, "");
}

function isObsidianProgram(value: string | undefined): boolean {
  if (value === undefined || value === "") return false;
  return posix.basename(value.replaceAll("\\", "/")) === obsidianProgram;
}

function unwrapOnce(node: ts.Expression): ts.Expression | undefined {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  ) {
    return node.expression;
  }
  return undefined;
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  const inner = unwrapOnce(node);
  return inner === undefined ? node : unwrapExpression(inner);
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return undefined;
}

function collectConstBindings(
  sourceFile: ts.SourceFile,
): ReadonlyMap<string, ts.Expression> {
  const bindings = new Map<string, ts.Expression>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclarationList(node) &&
      (node.flags & ts.NodeFlags.Const) !== 0
    ) {
      for (const declaration of node.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer !== undefined
        ) {
          bindings.set(declaration.name.text, declaration.initializer);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return bindings;
}

function recordImportAliases(
  node: ts.ImportDeclaration,
  aliases: Map<string, string>,
): void {
  const namedBindings = node.importClause?.namedBindings;
  if (namedBindings === undefined || !ts.isNamedImports(namedBindings)) return;
  for (const specifier of namedBindings.elements) {
    if (specifier.propertyName !== undefined) {
      aliases.set(specifier.name.text, specifier.propertyName.text);
    }
  }
}

function recordBindingAliases(
  node: ts.ObjectBindingPattern,
  aliases: Map<string, string>,
): void {
  for (const element of node.elements) {
    if (element.propertyName === undefined || !ts.isIdentifier(element.name)) {
      continue;
    }
    const original = propertyNameText(element.propertyName);
    if (original !== undefined) {
      aliases.set(element.name.text, original);
    }
  }
}

function collectNameAliases(
  sourceFile: ts.SourceFile,
): ReadonlyMap<string, string> {
  const aliases = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      recordImportAliases(node, aliases);
    } else if (ts.isObjectBindingPattern(node)) {
      recordBindingAliases(node, aliases);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return aliases;
}

function resolveAliasedName(
  name: string,
  aliases: ReadonlyMap<string, string>,
): string {
  const seen = new Set<string>();
  let current = name;
  while (!seen.has(current)) {
    seen.add(current);
    const next = aliases.get(current);
    if (next === undefined) return current;
    current = next;
  }
  return current;
}

function resolveBinding(
  node: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
  seen: ReadonlySet<string>,
): ts.Expression {
  const unwrapped = unwrapExpression(node);
  if (!ts.isIdentifier(unwrapped) || seen.has(unwrapped.text)) {
    return unwrapped;
  }
  const bound = bindings.get(unwrapped.text);
  if (bound === undefined) return unwrapped;
  const nextSeen = new Set(seen);
  nextSeen.add(unwrapped.text);
  return resolveBinding(bound, bindings, nextSeen);
}

function stringValueOf(
  node: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
  seen: ReadonlySet<string> = new Set(),
): string | undefined {
  const resolved = resolveBinding(node, bindings, seen);
  if (
    ts.isStringLiteral(resolved) ||
    ts.isNoSubstitutionTemplateLiteral(resolved)
  ) {
    return resolved.text;
  }
  if (ts.isTemplateExpression(resolved)) {
    if (resolved.head.text.trimStart() !== "") {
      return resolved.head.text;
    }
    const firstSpan = resolved.templateSpans[0];
    return firstSpan === undefined
      ? undefined
      : stringValueOf(firstSpan.expression, bindings, seen);
  }
  return undefined;
}

function firstArrayElementString(
  node: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
  seen: ReadonlySet<string> = new Set(),
): string | undefined {
  const resolved = resolveBinding(node, bindings, seen);
  if (!ts.isArrayLiteralExpression(resolved)) return undefined;
  const first = resolved.elements[0];
  if (first === undefined || ts.isSpreadElement(first)) return undefined;
  return stringValueOf(first, bindings, seen);
}

function objectPropertyValue(
  node: ts.Expression,
  propertyName: string,
  bindings: ReadonlyMap<string, ts.Expression>,
): ts.Expression | undefined {
  const resolved = resolveBinding(node, bindings, new Set());
  if (!ts.isObjectLiteralExpression(resolved)) return undefined;
  for (const property of resolved.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      propertyNameText(property.name) === propertyName
    ) {
      return property.initializer;
    }
    if (
      ts.isShorthandPropertyAssignment(property) &&
      property.name.text === propertyName
    ) {
      return property.name;
    }
  }
  return undefined;
}

function firstShellWord(text: string): string | undefined {
  const trimmed = text.trimStart();
  if (trimmed === "") return undefined;
  const end = trimmed.search(/\s/);
  return end === -1 ? trimmed : trimmed.slice(0, end);
}

function calleeNameOf(expr: ts.Expression): CalleeName | undefined {
  const unwrapped = unwrapExpression(expr);
  if (ts.isIdentifier(unwrapped)) {
    return { objectName: undefined, name: unwrapped.text };
  }
  if (ts.isPropertyAccessExpression(unwrapped)) {
    const target = unwrapExpression(unwrapped.expression);
    return {
      objectName: ts.isIdentifier(target) ? target.text : undefined,
      name: unwrapped.name.text,
    };
  }
  return undefined;
}

function formatCallee(callee: CalleeName): string {
  return callee.objectName === undefined
    ? callee.name
    : `${callee.objectName}.${callee.name}`;
}

function startsObsidianViaSpawn(
  firstArg: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
): boolean {
  if (isObsidianProgram(firstArrayElementString(firstArg, bindings))) {
    return true;
  }
  if (isObsidianProgram(stringValueOf(firstArg, bindings))) {
    return true;
  }
  const cmdProp = objectPropertyValue(firstArg, "cmd", bindings);
  return (
    cmdProp !== undefined &&
    isObsidianProgram(firstArrayElementString(cmdProp, bindings))
  );
}

function startsObsidianViaExecShell(
  firstArg: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
): boolean {
  const commandText = stringValueOf(firstArg, bindings);
  return (
    commandText !== undefined && isObsidianProgram(firstShellWord(commandText))
  );
}

function startsObsidianViaCommandObject(
  firstArg: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
): boolean {
  const commandProp = objectPropertyValue(firstArg, "command", bindings);
  return (
    commandProp !== undefined &&
    isObsidianProgram(firstArrayElementString(commandProp, bindings))
  );
}

function matchesObsidianCall(
  runnerName: string,
  firstArg: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
): boolean {
  if (spawnLikeRunners.has(runnerName)) {
    return startsObsidianViaSpawn(firstArg, bindings);
  }
  if (execFileRunners.has(runnerName)) {
    return isObsidianProgram(stringValueOf(firstArg, bindings));
  }
  if (execShellRunners.has(runnerName)) {
    return startsObsidianViaExecShell(firstArg, bindings);
  }
  if (commandArrayRunners.has(runnerName)) {
    return isObsidianProgram(firstArrayElementString(firstArg, bindings));
  }
  if (commandObjectRunners.has(runnerName)) {
    return startsObsidianViaCommandObject(firstArg, bindings);
  }
  return false;
}

function obsidianCallFormForCall(
  node: ts.CallExpression,
  bindings: ReadonlyMap<string, ts.Expression>,
  aliases: ReadonlyMap<string, string>,
): string | undefined {
  const callee = calleeNameOf(node.expression);
  const firstArg = node.arguments[0];
  if (callee === undefined || firstArg === undefined) return undefined;
  const resolvedRunner =
    callee.objectName === undefined
      ? resolveAliasedName(callee.name, aliases)
      : callee.name;
  return matchesObsidianCall(resolvedRunner, firstArg, bindings)
    ? formatCallee(callee)
    : undefined;
}

function firstTemplateShellWord(
  template: ts.TemplateLiteral,
  bindings: ReadonlyMap<string, ts.Expression>,
): string | undefined {
  if (ts.isNoSubstitutionTemplateLiteral(template)) {
    return firstShellWord(template.text);
  }
  const headWord = firstShellWord(template.head.text);
  if (headWord !== undefined) return headWord;
  const firstSpan = template.templateSpans[0];
  if (firstSpan === undefined) return undefined;
  const resolved = stringValueOf(firstSpan.expression, bindings);
  return resolved === undefined ? undefined : firstShellWord(resolved);
}

function obsidianCallFormForTaggedTemplate(
  node: ts.TaggedTemplateExpression,
  bindings: ReadonlyMap<string, ts.Expression>,
  aliases: ReadonlyMap<string, string>,
): string | undefined {
  const callee = calleeNameOf(node.tag);
  if (callee === undefined) return undefined;
  const resolvedTag =
    callee.objectName === undefined
      ? resolveAliasedName(callee.name, aliases)
      : callee.name;
  if (resolvedTag !== "$") return undefined;
  if (callee.objectName !== undefined && callee.objectName !== "Bun") {
    return undefined;
  }
  return isObsidianProgram(firstTemplateShellWord(node.template, bindings))
    ? formatCallee(callee)
    : undefined;
}

export function obsidianProcessCallRefusals(
  filePath: string,
  sourceText: string,
): readonly ObsidianProcessCallRefusal[] {
  const normalizedPath = normalizeRepoPath(filePath);
  if (normalizedPath === obsidianDoorPath) return [];

  const sourceFile = ts.createSourceFile(
    normalizedPath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const bindings = collectConstBindings(sourceFile);
  const aliases = collectNameAliases(sourceFile);
  const refusals: ObsidianProcessCallRefusal[] = [];

  const record = (node: ts.Node, callForm: string): void => {
    const line =
      sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
      1;
    refusals.push({
      filePath: normalizedPath,
      line,
      callForm,
      message: `${normalizedPath}:${String(line)}: ${callForm} starts "${obsidianProgram}" outside ${obsidianDoorPath}. Repair: route every Obsidian command-line call through ${obsidianDoorPath}.`,
    });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callForm = obsidianCallFormForCall(node, bindings, aliases);
      if (callForm !== undefined) record(node, callForm);
    } else if (ts.isTaggedTemplateExpression(node)) {
      const callForm = obsidianCallFormForTaggedTemplate(
        node,
        bindings,
        aliases,
      );
      if (callForm !== undefined) record(node, callForm);
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return refusals;
}
