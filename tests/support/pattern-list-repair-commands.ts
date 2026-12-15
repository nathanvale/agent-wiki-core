import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";
import { readRepoJson } from "./cli-docs-conformance.ts";
import { readList, readRecord } from "./json.ts";
import {
  objectPropertyInitializer,
  sameFileVariableInitializers,
  unwrapAs,
} from "./pattern-list-repair-checks.ts";

type RouteOptions = {
  readonly known: ReadonlySet<string>;
  readonly required: readonly string[];
};

const globalSwitches = new Set<string>(["--json", "--help"]);
const externalTools = new Set<string>(["bun", "bunx", "rumdl"]);
const runProseWords = new Set<string>([
  "a",
  "after",
  "again",
  "an",
  "and",
  "before",
  "first",
  "from",
  "in",
  "it",
  "on",
  "once",
  "or",
  "ran",
  "that",
  "the",
  "this",
  "to",
  "with",
]);
const sentenceSplit = /\.\s+/;
const clauseSplit =
  /(?:;|,\s+and\s+then\s+|\s+and\s+then\s+|,\s+then\s+|\s+then\s+|,\s+or\s+|\s+or\s+|\s+first\b(?:\s*[,;.]?\s+|\s*$))/i;
const clauseEnd =
  /(\.\s|\.$|;|, | to | so | before | after | and | once | for | with (?!-)|\)$|`)/;
const runVerbCommand =
  /\b(?:rerun|run:?)\s+(?:`)?([a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,2})/gi;
const leadingRoutePattern =
  /^(?:[`'"(\s,]+)?(?:and\s+)?(?:with\s+)?(?:`)?([a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,2})/i;
const backtickRoutePattern = /`([a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,2})/gi;
const withRouteOptionPattern =
  /\bwith\s+(?:`)?([a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,2})\s+--/gi;

function routeOptionsOf(entry: unknown, key: string): [string, RouteOptions] {
  const item = readRecord(entry, `${key}.commands[]`);
  const command = readRecord(item["command"], `${key}.command`);
  const route = readList(command["route"], `${key}.route`).join(" ");
  const input = readRecord(item["input"], `${key}.input`);
  const options = readList(input["options"], `${key}.options`).map((option) =>
    readRecord(option, `${key}.option`),
  );
  return [
    route,
    {
      known: new Set(options.map((option) => String(option["name"]))),
      required: options
        .filter((option) => option["required"] === true)
        .map((option) => String(option["name"])),
    },
  ];
}

function recordedRoutes(): ReadonlyMap<string, RouteOptions> {
  const surface = readRepoJson("recorded-surface.json");
  const routes = new Map<string, RouteOptions>();
  for (const key of ["discovery", "fixtureDiscovery"] as const) {
    const discovery = readRecord(surface[key], key);
    const result = readRecord(discovery["result"], `${key}.result`);
    const data = readRecord(result["data"], `${key}.result.data`);
    for (const entry of readList(data["commands"], `${key}.commands`)) {
      const [route, options] = routeOptionsOf(entry, key);
      if (route.length > 0 && !route.startsWith("--")) {
        routes.set(route, options);
      }
    }
  }
  return routes;
}

let routeTable: ReadonlyMap<string, RouteOptions> | undefined;

function routeIn(
  words: readonly string[],
  routes: ReadonlyMap<string, RouteOptions>,
): string | undefined {
  return [3, 2, 1]
    .map((count) => words.slice(0, count).join(" "))
    .find((candidate) => routes.has(candidate));
}

function commandProblems(input: {
  readonly route: string;
  readonly declared: RouteOptions;
  readonly clause: string;
  readonly rerunInClause: boolean;
}): readonly string[] {
  const options = [...input.clause.matchAll(/--[a-z][a-z-]*/g)]
    .map((found) => found[0])
    .filter((option) => !globalSwitches.has(option));
  if (options.length === 0 && input.rerunInClause) return [];
  const unknown = options
    .filter((option) => !input.declared.known.has(option))
    .map((option) => `${input.route} has no option ${option}`);
  const missing = input.declared.required.filter(
    (option) => !options.includes(option),
  );
  return missing.length > 0
    ? [...unknown, `${input.route} needs ${missing.join(", ")}`]
    : unknown;
}

function sliceClause(
  source: string,
  matchStart: number,
  length: number,
): string {
  const tail = source.slice(matchStart + length);
  const end = clauseEnd.exec(tail)?.index ?? tail.length;
  return `${source.slice(matchStart, matchStart + length)}${tail.slice(0, end)}`;
}

function declaredRouteOf(
  wordsText: string,
  routes: ReadonlyMap<string, RouteOptions>,
): {
  readonly words: readonly string[];
  readonly route: string;
  readonly declared: RouteOptions;
} | null {
  const words = wordsText.toLowerCase().split(/\s+/);
  const route = routeIn(words, routes);
  const declared = route === undefined ? undefined : routes.get(route);
  return route === undefined || declared === undefined
    ? null
    : { words, route, declared };
}

function clauseVerbProblems(
  clause: string,
  routes: ReadonlyMap<string, RouteOptions>,
): readonly string[] {
  return [...clause.matchAll(runVerbCommand)].flatMap((match) => {
    const wordsText = match[1] ?? "";
    const resolved = declaredRouteOf(wordsText, routes);
    if (resolved === null) {
      const words = wordsText.toLowerCase().split(/\s+/);
      const firstWord = words[0] ?? "";
      return externalTools.has(firstWord) || runProseWords.has(firstWord)
        ? []
        : [`unmounted route "${words.join(" ")}"`];
    }
    const sliced = sliceClause(clause, match.index ?? 0, match[0].length);
    const isRerunVerb = /^rerun\b/i.test(match[0]);
    const rerunInClause = !isRerunVerb && /\bagain\b|the same/i.test(sliced);
    return commandProblems({
      route: resolved.route,
      declared: resolved.declared,
      clause: sliced,
      rerunInClause,
    });
  });
}

function patternRouteProblems(
  clause: string,
  pattern: RegExp,
  routes: ReadonlyMap<string, RouteOptions>,
): readonly string[] {
  return [...clause.matchAll(pattern)].flatMap((match) => {
    const resolved = declaredRouteOf(match[1] ?? "", routes);
    if (resolved === null) return [];
    const sliced = sliceClause(clause, match.index ?? 0, match[0].length);
    return commandProblems({
      route: resolved.route,
      declared: resolved.declared,
      clause: sliced,
      rerunInClause: false,
    });
  });
}

function clauseBareRouteProblems(
  clause: string,
  routes: ReadonlyMap<string, RouteOptions>,
  afterCommand: boolean,
): readonly string[] {
  if (afterCommand) {
    const leading = leadingRoutePattern.exec(clause);
    if (leading !== null) {
      const resolved = declaredRouteOf(leading[1] ?? "", routes);
      if (resolved !== null) {
        return commandProblems({
          route: resolved.route,
          declared: resolved.declared,
          clause: sliceClause(clause, 0, leading[0].length),
          rerunInClause: false,
        });
      }
    }
  }
  return [
    ...patternRouteProblems(clause, backtickRoutePattern, routes),
    ...patternRouteProblems(clause, withRouteOptionPattern, routes),
  ];
}

function sentenceCommandProblems(
  sentence: string,
  routes: ReadonlyMap<string, RouteOptions>,
): readonly string[] {
  const clauses = sentence
    .split(clauseSplit)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const problems: string[] = [];
  let sawCommand = false;
  for (const clause of clauses) {
    const hasVerb = new RegExp(runVerbCommand.source, "i").test(clause);
    if (hasVerb) {
      problems.push(...clauseVerbProblems(clause, routes));
      sawCommand = true;
    } else {
      problems.push(...clauseBareRouteProblems(clause, routes, sawCommand));
    }
  }
  return problems;
}

function repairCommandProblems(
  repair: string,
  routes: ReadonlyMap<string, RouteOptions>,
): readonly string[] {
  return repair
    .split(sentenceSplit)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0)
    .flatMap((sentence) => sentenceCommandProblems(sentence, routes));
}

function isPropertyNamed(node: ts.Node, name: string): boolean {
  const parent = node.parent;
  return (
    ts.isPropertyAssignment(parent) &&
    ts.isIdentifier(parent.name) &&
    parent.name.text === name
  );
}

function isStationInstructionText(node: ts.Node): boolean {
  const parent = node.parent;
  if (
    !ts.isPropertyAssignment(parent) ||
    !ts.isIdentifier(parent.name) ||
    parent.name.text !== "text" ||
    !ts.isObjectLiteralExpression(parent.parent)
  ) {
    return false;
  }
  const kind = objectPropertyInitializer(parent.parent, "kind");
  if (kind === undefined) return false;
  const unwrapped = unwrapAs(kind);
  return ts.isStringLiteral(unwrapped) && unwrapped.text === "instruction";
}

function isSectionFindingCommand(node: ts.Node): boolean {
  if (!isPropertyNamed(node, "command")) return false;
  const objectLiteral = node.parent.parent;
  if (!ts.isObjectLiteralExpression(objectLiteral)) return false;
  const call = objectLiteral.parent;
  if (!ts.isCallExpression(call)) return false;
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    return callee.text === "formatSectionFindingLine";
  }
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === "formatSectionFindingLine"
  );
}

function isRefusalLineRepairArgument(node: ts.Node): boolean {
  const parent = node.parent;
  if (!ts.isCallExpression(parent) || parent.arguments[1] !== node) {
    return false;
  }
  const callee = parent.expression;
  return (
    ts.isIdentifier(callee) &&
    (callee.text === "refusalLine" || callee.text === "ensureRefusalLine")
  );
}

function repairSegmentsOf(node: ts.Node, literal: string): readonly string[] {
  if (literal.includes("Repair:")) {
    return literal.split("Repair:").slice(1);
  }
  if (literal.includes("Next step:")) {
    return literal.split("Next step:").slice(1);
  }
  if (/\bRun:\s/.test(literal)) {
    return [literal];
  }
  if (isSectionFindingCommand(node)) {
    return [`Run: ${literal}`];
  }
  if (
    isPropertyNamed(node, "repairAction") ||
    isPropertyNamed(node, "repair") ||
    isStationInstructionText(node) ||
    isRefusalLineRepairArgument(node)
  ) {
    return [literal];
  }
  return [];
}

function resolveTemplateText(
  node: ts.TemplateExpression,
  constants: ReadonlyMap<string, ts.Expression>,
  visiting: ReadonlySet<string>,
): string {
  return node.templateSpans.reduce((result, span) => {
    const resolved = resolveConstantText(span.expression, constants, visiting);
    return `${result}${resolved ?? "<value>"}${span.literal.text}`;
  }, node.head.text);
}

function resolvePlusText(
  node: ts.BinaryExpression,
  constants: ReadonlyMap<string, ts.Expression>,
  visiting: ReadonlySet<string>,
): string | undefined {
  const left = resolveConstantText(node.left, constants, visiting);
  const right = resolveConstantText(node.right, constants, visiting);
  if (left === undefined && right === undefined) return undefined;
  return `${left ?? "<value>"}${right ?? "<value>"}`;
}

function resolveConstantText(
  node: ts.Expression,
  constants: ReadonlyMap<string, ts.Expression>,
  visiting: ReadonlySet<string>,
): string | undefined {
  const unwrapped = unwrapAs(node);
  if (
    ts.isStringLiteral(unwrapped) ||
    ts.isNoSubstitutionTemplateLiteral(unwrapped)
  ) {
    return unwrapped.text;
  }
  if (ts.isTemplateExpression(unwrapped)) {
    return resolveTemplateText(unwrapped, constants, visiting);
  }
  if (
    ts.isBinaryExpression(unwrapped) &&
    unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    return resolvePlusText(unwrapped, constants, visiting);
  }
  if (!ts.isIdentifier(unwrapped) || visiting.has(unwrapped.text)) {
    return undefined;
  }
  const target = constants.get(unwrapped.text);
  if (target === undefined) return undefined;
  return resolveConstantText(
    target,
    constants,
    new Set([...visiting, unwrapped.text]),
  );
}

function stringRootExpression(node: ts.Node): ts.Expression | undefined {
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateExpression(node)
  ) {
    return node;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    !(
      ts.isBinaryExpression(node.parent) &&
      node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken
    )
  ) {
    return node;
  }
  return undefined;
}

export function findUnrunnableRepairCommandLines(
  file: string,
  text: string,
): readonly number[] {
  routeTable ??= recordedRoutes();
  const routes = routeTable;
  const sourceFile = parseTsSource(file, text);
  const constants = sameFileVariableInitializers(sourceFile, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    const root = stringRootExpression(node);
    if (root !== undefined) {
      const resolved = resolveConstantText(root, constants, new Set<string>());
      if (resolved !== undefined) {
        const segments = repairSegmentsOf(root, resolved);
        if (
          segments.some(
            (segment) => repairCommandProblems(segment, routes).length > 0,
          )
        ) {
          lines.push(lineNumberOf(sourceFile, root));
        }
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}
