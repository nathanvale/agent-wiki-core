import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";

const calendarBrandNames = new Set<string>(["TimeZoneName", "LocalDay"]);

function receiverName(expression: ts.Expression): string | null {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

function isDirectClockFaultArgument(
  node: ts.PropertyAccessExpression,
): boolean {
  const parent = node.parent;
  return (
    ts.isCallExpression(parent) &&
    ts.isIdentifier(parent.expression) &&
    parent.expression.text === "clockFault"
  );
}

function isOldCalendarSettingRead(node: ts.PropertyAccessExpression): boolean {
  const prop = node.name.text;
  const owner = receiverName(node.expression);
  if (owner === "family" && prop === "clock") return true;
  if (owner === "ingestion" && prop === "clock") return true;
  if (owner === "relationship" && (prop === "clock" || prop === "timeZone")) {
    return true;
  }
  return false;
}

export function collectMatchingLines(
  file: string,
  text: string,
  matches: (node: ts.Node) => boolean,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (matches(node)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

function isCallTo(node: ts.Node, names: ReadonlySet<string>): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    names.has(node.expression.text)
  );
}

const readClockCalls = new Set<string>(["readClock"]);
const timeZoneCheckCalls = new Set<string>(["isTimeZoneName", "timeZoneFault"]);

export function findCalendarClockReadLines(
  file: string,
  text: string,
): readonly number[] {
  return collectMatchingLines(
    file,
    text,
    (node) =>
      isCallTo(node, readClockCalls) ||
      (ts.isPropertyAccessExpression(node) &&
        isOldCalendarSettingRead(node) &&
        !isDirectClockFaultArgument(node)),
  );
}

function typeNameText(name: ts.EntityName): string {
  return ts.isIdentifier(name) ? name.text : name.right.text;
}

function typeNodeContainsBrand(node: ts.Node): boolean {
  if (
    ts.isTypeReferenceNode(node) &&
    calendarBrandNames.has(typeNameText(node.typeName))
  ) {
    return true;
  }
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && typeNodeContainsBrand(child)) {
      found = true;
    }
  });
  return found;
}

export function findCalendarBrandAssertionLines(
  file: string,
  text: string,
): readonly number[] {
  return collectMatchingLines(
    file,
    text,
    (node) =>
      (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
      typeNodeContainsBrand(node.type),
  );
}

export function findCalendarTimeZoneCheckLines(
  file: string,
  text: string,
): readonly number[] {
  return collectMatchingLines(
    file,
    text,
    (node) =>
      isCallTo(node, timeZoneCheckCalls) ||
      (ts.isFunctionDeclaration(node) && node.name?.text === "timeZoneFault"),
  );
}

export const calendarPatternRuleSamples = [
  {
    ruleId: "calendar-clock-reads",
    sampleFile: "src/sample/calendar.ts",
    mustMatch: [
      'const now = readClock(clock, "family.clock");',
      "const f = options.family?.clock;",
      "const i = request.ingestion.clock;",
      "const r = options.relationship.clock;",
      "const z = options.relationship.timeZone;",
    ],
    mustAllow: [
      "const read = options.calendar.read();",
      "const fault = clockFault(family.clock);",
      "const z = options.calendar.timeZone;",
    ],
  },
  {
    ruleId: "calendar-brand-assertions",
    sampleFile: "src/sample/brands.ts",
    mustMatch: [
      'const tz = "UTC" as TimeZoneName;',
      'const day = "2026-12-06" as LocalDay;',
      'const tz2 = <TimeZoneName>"UTC";',
    ],
    mustAllow: [
      'const tz = parseTimeZoneName("UTC");',
      'const day = parseLocalDay("2026-12-06");',
      'const d: LocalDay = localDayOf(now, "UTC");',
      'const s = "UTC" as const;',
    ],
  },
  {
    ruleId: "calendar-time-zone-checks",
    sampleFile: "src/sample/timezone.ts",
    mustMatch: [
      'if (!isTimeZoneName("UTC")) return;',
      "const fault = timeZoneFault(value);",
      "function timeZoneFault(value: unknown) { return value; }",
    ],
    mustAllow: [
      'const tz = parseTimeZoneName("UTC");',
      'const day = localDayOf(now, "UTC");',
      "const calendars = assertCalendars(settings);",
    ],
  },
] as const;
