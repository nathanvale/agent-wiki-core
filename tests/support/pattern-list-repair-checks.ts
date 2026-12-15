import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";
import { readRepoJson } from "./cli-docs-conformance.ts";
import { readList, readRecord } from "./json.ts";

const failureKinds = new Set<string>([
  "refused",
  "precondition",
  "precondition-unmet",
  "unavailable",
  "unconfirmed",
  "unreadable",
  "refuse",
  "problem",
  "owner-required",
  "held",
  "unresolved",
  "store-refused",
  "erasure-refused",
  "batch-refused",
  "epoch-stale",
  "target-changed",
  "surface-fault",
  "ineligible",
  "blocked",
]);

const refusalFunctionName = /Refusal(For|Text|Message)?$|^refusal[A-Z]/;
const successCause = /success|succeeded/i;
const textCarrierName =
  /(message|detail|repair|reason|normalized|summary|prefix|suffix|text)$/i;

type TextVerdict = "repair" | "none" | "dynamic";

function objectPropertyInitializer(
  literal: ts.ObjectLiteralExpression,
  name: string,
): ts.Expression | undefined {
  for (const property of literal.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name
    ) {
      return property.initializer;
    }
  }
  return undefined;
}

function unwrapAs(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function literalParts(node: ts.Expression): readonly string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text];
  }
  if (ts.isTemplateExpression(node)) {
    return [
      node.head.text,
      ...node.templateSpans.map((span) => span.literal.text),
    ];
  }
  return [];
}

function calleeName(call: ts.CallExpression): string {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return "";
}

function carriesText(node: ts.Expression): boolean {
  if (ts.isIdentifier(node)) return textCarrierName.test(node.text);
  if (ts.isPropertyAccessExpression(node)) {
    return textCarrierName.test(node.name.text);
  }
  if (!ts.isCallExpression(node)) return false;
  const name = calleeName(node);
  return refusalFunctionName.test(name) || /repair|text$/i.test(name);
}

function repairNamesOf(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      literalParts(node.initializer).some((part) => part.includes("Repair:"))
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

function conditionalVerdict(sides: readonly TextVerdict[]): TextVerdict {
  if (sides.includes("none")) return "none";
  return sides.includes("dynamic") ? "dynamic" : "repair";
}

function templateVerdict(
  node: ts.TemplateExpression,
  repairNames: ReadonlySet<string>,
): TextVerdict | undefined {
  const spans = node.templateSpans.map((span) => span.expression);
  if (spans.some((span) => ts.isIdentifier(span) && repairNames.has(span.text)))
    return "repair";
  if (!spans.some(carriesText)) return undefined;
  return literalParts(node).join("").includes("Repair:") ? "repair" : "dynamic";
}

function textVerdict(
  node: ts.Expression,
  repairNames: ReadonlySet<string>,
): TextVerdict {
  if (ts.isParenthesizedExpression(node)) {
    return textVerdict(node.expression, repairNames);
  }
  if (ts.isConditionalExpression(node)) {
    return conditionalVerdict([
      textVerdict(node.whenTrue, repairNames),
      textVerdict(node.whenFalse, repairNames),
    ]);
  }
  const template = ts.isTemplateExpression(node)
    ? templateVerdict(node, repairNames)
    : undefined;
  if (template !== undefined) return template;
  const parts = literalParts(node);
  if (parts.length === 0) return "dynamic";
  return parts.join("").includes("Repair:") ? "repair" : "none";
}

function importsWikiRefused(file: string, sourceFile: ts.SourceFile): boolean {
  if (file === "src/shared/wiki-command.ts") return true;
  return sourceFile.statements.some((statement) => {
    if (!ts.isImportDeclaration(statement)) return false;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) return false;
    if (!statement.moduleSpecifier.text.endsWith("wiki-command.ts"))
      return false;
    const bindings = statement.importClause?.namedBindings;
    return (
      bindings !== undefined &&
      ts.isNamedImports(bindings) &&
      bindings.elements.some((element) => element.name.text === "refused")
    );
  });
}

function functionNameOf(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node)) return node.name?.text;
  const parent = node.parent;
  if (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name)
  ) {
    return parent.name.text;
  }
  return undefined;
}

function enclosingFunctionName(node: ts.Node): string | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined && !ts.isFunctionLike(current)) {
    current = current.parent;
  }
  return current === undefined ? undefined : functionNameOf(current);
}

type RefusalTextReader = (
  node: ts.Node,
  context: {
    readonly wikiRefused: boolean;
    readonly sourceFile: ts.SourceFile;
  },
) => ts.Expression | undefined;

const refusedCallText: RefusalTextReader = (node, context) =>
  context.wikiRefused &&
  ts.isCallExpression(node) &&
  calleeName(node) === "refused" &&
  ts.isIdentifier(node.expression)
    ? node.arguments[0]
    : undefined;

const failureObjectText: RefusalTextReader = (node) => {
  if (!ts.isObjectLiteralExpression(node)) return undefined;
  const kind = objectPropertyInitializer(node, "kind");
  if (kind === undefined || !ts.isStringLiteral(kind)) return undefined;
  return failureKinds.has(kind.text)
    ? objectPropertyInitializer(node, "message")
    : undefined;
};

const resultBodyText: RefusalTextReader = (node, context) => {
  if (!ts.isCallExpression(node) || calleeName(node) !== "result")
    return undefined;
  if (!ts.isPropertyAccessExpression(node.expression)) return undefined;
  const [cause, body] = node.arguments;
  if (cause === undefined || body === undefined) return undefined;
  if (!ts.isObjectLiteralExpression(body)) return undefined;
  if (successCause.test(cause.getText(context.sourceFile))) return undefined;
  return objectPropertyInitializer(body, "message");
};

const refusalReturnText: RefusalTextReader = (node) =>
  ts.isReturnStatement(node) &&
  refusalFunctionName.test(enclosingFunctionName(node) ?? "")
    ? node.expression
    : undefined;

const assertThrowText: RefusalTextReader = (node) => {
  if (!ts.isThrowStatement(node) || !ts.isNewExpression(node.expression))
    return undefined;
  const created = node.expression;
  if (!ts.isIdentifier(created.expression)) return undefined;
  if (created.expression.text !== "Error") return undefined;
  return /^assert[A-Z]/.test(enclosingFunctionName(node) ?? "")
    ? created.arguments?.[0]
    : undefined;
};

const refusalTextReaders: readonly RefusalTextReader[] = [
  refusedCallText,
  failureObjectText,
  resultBodyText,
  refusalReturnText,
  assertThrowText,
];

export function findRefusalMessageWithoutRepairLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const repairNames = repairNamesOf(sourceFile);
  const context = {
    wikiRefused: importsWikiRefused(file, sourceFile),
    sourceFile,
  };
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    for (const read of refusalTextReaders) {
      const refusal = read(node, context);
      if (
        refusal !== undefined &&
        textVerdict(refusal, repairNames) === "none"
      ) {
        lines.push(lineNumberOf(sourceFile, refusal));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

type RouteOptions = {
  readonly known: ReadonlySet<string>;
  readonly required: readonly string[];
};

const globalSwitches = new Set<string>(["--json", "--help"]);
const externalTools = new Set<string>(["bun", "rumdl"]);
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
const clauseEnd =
  /(\.\s|\.$|;|, | then | first\b| to | so | before | after | and | or | once | for | with |\)$|`)/;
const runCommand = /\b[Rr]un\s+(?:`)?([a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,2})/g;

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
  readonly rerun: boolean;
}): readonly string[] {
  const options = [...input.clause.matchAll(/--[a-z][a-z-]*/g)]
    .map((found) => found[0])
    .filter((option) => !globalSwitches.has(option));
  if (options.length === 0) return [];
  const unknown = options
    .filter((option) => !input.declared.known.has(option))
    .map((option) => `${input.route} has no option ${option}`);
  const missing = input.declared.required.filter(
    (option) => !options.includes(option),
  );
  return missing.length > 0 && !input.rerun
    ? [...unknown, `${input.route} needs ${missing.join(", ")}`]
    : unknown;
}

function repairCommandProblems(
  repair: string,
  routes: ReadonlyMap<string, RouteOptions>,
): readonly string[] {
  return [...repair.matchAll(runCommand)].flatMap((match) => {
    const words = (match[1] ?? "").split(/\s+/);
    const route = routeIn(words, routes);
    const declared = route === undefined ? undefined : routes.get(route);
    if (route === undefined || declared === undefined) {
      const firstWord = words[0] ?? "";
      return externalTools.has(firstWord) || runProseWords.has(firstWord)
        ? []
        : [`unmounted route "${words.join(" ")}"`];
    }
    const tail = repair.slice((match.index ?? 0) + match[0].length);
    const end = clauseEnd.exec(tail)?.index ?? tail.length;
    const rerun = /\bagain\b|the same/.test(tail.slice(0, end + 40));
    const clause = `${match[0]}${tail.slice(0, end)}`;
    return commandProblems({ route, declared, clause, rerun });
  });
}

function isStationRepairAction(node: ts.Node): boolean {
  const parent = node.parent;
  return (
    ts.isPropertyAssignment(parent) &&
    ts.isIdentifier(parent.name) &&
    parent.name.text === "repairAction"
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

function repairSegmentsOf(node: ts.Node, literal: string): readonly string[] {
  if (literal.includes("Repair:")) {
    return literal.split("Repair:").slice(1);
  }
  if (isStationRepairAction(node) || isStationInstructionText(node)) {
    return [literal];
  }
  return [];
}

function joinedLiteralText(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;
  if (ts.isTemplateExpression(node)) return literalParts(node).join("<value>");
  return undefined;
}

export function findUnrunnableRepairCommandLines(
  file: string,
  text: string,
): readonly number[] {
  routeTable ??= recordedRoutes();
  const routes = routeTable;
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    const literal = joinedLiteralText(node);
    if (literal !== undefined) {
      const segments = repairSegmentsOf(node, literal);
      if (
        segments.some(
          (segment) => repairCommandProblems(segment, routes).length > 0,
        )
      ) {
        lines.push(lineNumberOf(sourceFile, node));
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}
