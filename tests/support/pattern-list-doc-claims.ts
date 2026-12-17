import ts from "typescript";
import { nextFence } from "../../src/block-marker/rules.ts";
import { readList, readRecord, readString, readStringArray } from "./json.ts";
import { parseTsSource } from "./pattern-lists.ts";
import type { PatternHit, PatternScanContext } from "./pattern-lists.ts";

type RouteOptions = ReadonlyMap<string, ReadonlySet<string>>;

type SurfaceClaims = {
  readonly routeOptions: RouteOptions;
  readonly exitCodes: ReadonlySet<number>;
};

export const everyRouteFlags = new Set<string>(["--json", "--help"]);
const externalToolFlags = new Set<string>([
  "--no-env-file",
  "--fix-dry-run",
  "--remove-label",
  "--admin",
]);
const cliNamePrefixes = new Set<string>(["agent-wiki-core", "<cli>"]);
const exampleDocValues = new Set<string>(["meeting-notes", "msg-global-4812"]);

const flagTokenPattern = /^\[?(--[a-z][a-z0-9-]*)/;
const routeWordPattern = /^[a-z][a-z0-9-]*$/;
const causeCodePattern = /^(?:DOMAIN|SUCCESS)_[A-Z0-9_]+$/;
const findingCodePattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const exitCodePattern = /\bexit(?:s|\s+(?:code|status))?\s+`?(\d+)`?\b/gi;

function recordStationExitCodes(
  stationsValue: unknown,
  exitCodes: Set<number>,
  label: string,
): void {
  if (!Array.isArray(stationsValue)) return;
  for (const rawStation of readList(stationsValue, label)) {
    const station = readRecord(rawStation, label);
    const exitCode = station["exitCode"];
    if (typeof exitCode === "number" && Number.isInteger(exitCode)) {
      exitCodes.add(exitCode);
    }
  }
}

export function recordedSurfaceCommands(
  surface: Record<string, unknown>,
): readonly {
  readonly key: "discovery" | "fixtureDiscovery";
  readonly record: Record<string, unknown>;
}[] {
  const entries: {
    readonly key: "discovery" | "fixtureDiscovery";
    readonly record: Record<string, unknown>;
  }[] = [];
  for (const key of ["discovery", "fixtureDiscovery"] as const) {
    const discovery = readRecord(surface[key], key);
    const result = readRecord(discovery["result"], `${key}.result`);
    const data = readRecord(result["data"], `${key}.result.data`);
    for (const entry of readList(data["commands"], `${key}.commands`)) {
      entries.push({ key, record: readRecord(entry, `${key}.commands[]`) });
    }
  }
  return entries;
}

export function collectSurfaceClaims(surfaceText: string): SurfaceClaims {
  const parsed: unknown = JSON.parse(surfaceText);
  const surface = readRecord(parsed, "recorded-surface.json");
  const options = new Map<string, Set<string>>();
  const exitCodes = new Set<number>();
  for (const { key, record } of recordedSurfaceCommands(surface)) {
    const command = readRecord(record["command"], "command");
    const route = readStringArray(command["route"], "command.route").join(" ");
    if (route === "" || route.startsWith("-")) continue;
    const input = readRecord(record["input"], "input");
    const names = options.get(route) ?? new Set<string>();
    for (const rawOption of readList(input["options"], "input.options")) {
      const option = readRecord(rawOption, "option");
      names.add(readString(option["name"], "option.name"));
    }
    options.set(route, names);
    recordStationExitCodes(record["stations"], exitCodes, `${key}.stations`);
  }
  return { routeOptions: options, exitCodes };
}

export function visitSourceNodes(
  srcContents: ReadonlyMap<string, string>,
  onNode: (node: ts.Node) => void,
): void {
  for (const [file, text] of srcContents.entries()) {
    const visit = (node: ts.Node): void => {
      onNode(node);
      ts.forEachChild(node, visit);
    };
    visit(parseTsSource(file, text));
  }
}

export function collectDeclaredCodes(
  srcContents: ReadonlyMap<string, string>,
): ReadonlySet<string> {
  const codes = new Set<string>();
  visitSourceNodes(srcContents, (node) => {
    if (ts.isStringLiteralLike(node)) codes.add(node.text);
  });
  return codes;
}

export function proseSpans(text: string): readonly {
  readonly line: number;
  readonly text: string;
  readonly spans: readonly string[];
}[] {
  const result: { line: number; text: string; spans: string[] }[] = [];
  let fence: string | null = null;
  const rawLines = text.split(/\r?\n/);
  for (let index = 0; index < rawLines.length; index += 1) {
    const line = rawLines[index] ?? "";
    const updatedFence = nextFence(fence, line);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (inFence) continue;
    const spans = [...line.matchAll(/`([^`]+)`/g)].map(
      (match) => match[1] ?? "",
    );
    result.push({ line: index + 1, text: line, spans });
  }
  return result;
}

function routeOfSpan(
  tokens: readonly string[],
  routeOptions: RouteOptions,
): string | null {
  const words = cliNamePrefixes.has(tokens[0] ?? "") ? tokens.slice(1) : tokens;
  let prefixLength = 0;
  for (const word of words) {
    if (!routeWordPattern.test(word)) break;
    prefixLength += 1;
  }
  for (let length = prefixLength; length >= 1; length -= 1) {
    const candidate = words.slice(0, length).join(" ");
    if (routeOptions.has(candidate)) return candidate;
  }
  return null;
}

function flagsOf(tokens: readonly string[]): readonly string[] {
  return tokens.flatMap((token) => {
    const match = flagTokenPattern.exec(token);
    const flag = match?.[1];
    return flag === undefined ? [] : [flag];
  });
}

function flagOfAnyRoute(flag: string, routeOptions: RouteOptions): boolean {
  if (everyRouteFlags.has(flag)) return true;
  for (const names of routeOptions.values()) {
    if (names.has(flag)) return true;
  }
  return false;
}

function flagBelongsToRoute(
  flag: string,
  route: string,
  routeOptions: RouteOptions,
): boolean {
  if (everyRouteFlags.has(flag)) return true;
  return routeOptions.get(route)?.has(flag) === true;
}

function loneFlagsOf(tokens: readonly string[]): readonly string[] {
  if (!/^--[a-z][a-z0-9-]*(?:=.*)?$/.test(tokens[0] ?? "")) return [];
  return flagsOf(tokens);
}

function unknownFlagDetails(
  spans: readonly string[],
  routeOptions: RouteOptions,
): readonly string[] {
  const details: string[] = [];
  for (const span of spans) {
    const tokens = span.trim().split(/\s+/);
    const route = routeOfSpan(tokens, routeOptions);
    if (route !== null) {
      for (const flag of flagsOf(tokens)) {
        if (!flagBelongsToRoute(flag, route, routeOptions)) {
          details.push(`unknown flag ${flag} on "${route}"`);
        }
      }
      continue;
    }
    const loneFlags = loneFlagsOf(tokens).filter(
      (flag) => !externalToolFlags.has(flag),
    );
    for (const flag of loneFlags) {
      if (!flagOfAnyRoute(flag, routeOptions)) {
        details.push(`unknown flag ${flag}`);
      }
    }
  }
  return [...new Set(details)];
}

export function findUnknownDocFlagHits(
  _file: string,
  text: string,
  context: PatternScanContext,
): readonly PatternHit[] {
  return proseSpans(text).flatMap(({ line, spans }) =>
    spans.length === 0
      ? []
      : unknownFlagDetails(spans, context.routeOptions).map((detail) => ({
          line,
          detail,
        })),
  );
}

function isRouteWord(word: string, routeOptions: RouteOptions): boolean {
  for (const route of routeOptions.keys()) {
    if (route.split(" ").includes(word)) return true;
  }
  return false;
}

function undeclaredSpanCodeDetails(
  spans: readonly string[],
  shipped: boolean,
  context: PatternScanContext,
): readonly string[] {
  const details: string[] = [];
  for (const span of spans) {
    const code = span.trim();
    const isCause = causeCodePattern.test(code);
    const isFinding =
      shipped &&
      findingCodePattern.test(code) &&
      !exampleDocValues.has(code) &&
      !isRouteWord(code, context.routeOptions);
    if ((isCause || isFinding) && !context.declaredCodes.has(code)) {
      details.push(`undeclared code ${code}`);
    }
  }
  return details;
}

function undeclaredExitCodeDetails(
  lineText: string,
  declaredExitCodes: ReadonlySet<number>,
): readonly string[] {
  const details: string[] = [];
  for (const match of lineText.matchAll(exitCodePattern)) {
    const code = Number(match[1]);
    if (!declaredExitCodes.has(code)) {
      details.push(`undeclared exit code ${String(code)}`);
    }
  }
  return details;
}

export function findUndeclaredDocCodeHits(
  file: string,
  text: string,
  context: PatternScanContext,
): readonly PatternHit[] {
  const shipped = file.startsWith("skills/");
  const hits: PatternHit[] = [];
  for (const { line, text: lineText, spans } of proseSpans(text)) {
    const details = [
      ...undeclaredSpanCodeDetails(spans, shipped, context),
      ...(shipped
        ? undeclaredExitCodeDetails(lineText, context.declaredExitCodes)
        : []),
    ];
    for (const detail of new Set(details)) {
      hits.push({ line, detail });
    }
  }
  return hits;
}
