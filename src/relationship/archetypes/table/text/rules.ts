import { z } from "zod";
import { ingestionStringShapes } from "../../../../ingestion/rules.ts";
import { textRefusal } from "../../../../shared/text/rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

export const archetypeTableFileName = "archetypes.json";

const nameShapePattern = new RegExp(ingestionStringShapes.name);
export const archetypeNameSchema = z
  .string()
  .regex(nameShapePattern)
  .brand<"ArchetypeName">();
export const archetypeKindNameSchema = z
  .string()
  .regex(nameShapePattern)
  .brand<"ArchetypeKindName">();

export type ArchetypeName = z.infer<typeof archetypeNameSchema>;
export type ArchetypeKindName = z.infer<typeof archetypeKindNameSchema>;

export function parseArchetypeName(value: unknown): ArchetypeName | null {
  const parsed = archetypeNameSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseArchetypeKindName(
  value: unknown,
): ArchetypeKindName | null {
  const parsed = archetypeKindNameSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

type ArchetypeTableFindingKind =
  | "shape"
  | "unknown-key"
  | "duplicate-archetype"
  | "kind-conflict"
  | "section-conflict"
  | "section-title-conflict"
  | "field-conflict"
  | "field-contact-fact"
  | "cue-reserved"
  | "lens-wording"
  | "lens-book"
  | "lens-conflict"
  | "default-unknown";

export type ArchetypeTableFinding = {
  readonly path: string;
  readonly kind: ArchetypeTableFindingKind;
  readonly detail: string;
};

export function tableFinding(
  kind: ArchetypeTableFindingKind,
  detail: string,
): ArchetypeTableFinding {
  return { path: archetypeTableFileName, kind, detail };
}

function readJsonStringEnd(raw: string, start: number): number {
  let index = start + 1;
  while (index < raw.length) {
    const ch = raw.charCodeAt(index);
    if (ch === 0x5c) {
      index += 2;
      continue;
    }
    if (ch === 0x22) return index + 1;
    index += 1;
  }
  return raw.length;
}

function nextNonSpace(raw: string, start: number): number {
  let index = start;
  while (index < raw.length) {
    const ch = raw.charCodeAt(index);
    if (ch !== 0x20 && ch !== 0x09 && ch !== 0x0a && ch !== 0x0d) break;
    index += 1;
  }
  return index;
}

type JsonContainer = {
  readonly kind: "object" | "array";
  readonly inArchetypes: boolean;
  readonly seen: Set<string>;
  expectKey: boolean;
  pendingArchetypesKey: boolean;
};

type ScannerState = {
  readonly stack: JsonContainer[];
  readonly findings: ArchetypeTableFinding[];
};

function handleObjectKey(
  rawKey: string,
  state: ScannerState,
  top: JsonContainer,
): void {
  let key: unknown;
  try {
    key = JSON.parse(rawKey);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    state.findings.push(
      tableFinding(
        "shape",
        refusalLine({
          problem: "Invalid JSON string key in archetypes.json.",
          repair: "fix the JSON syntax in archetypes.json and run again.",
        }),
      ),
    );
    return;
  }
  if (typeof key !== "string") return;
  if (top.seen.has(key)) {
    if (top.inArchetypes) {
      state.findings.push(
        tableFinding(
          "duplicate-archetype",
          `Key "archetypes.${key}" is declared more than once.`,
        ),
      );
    } else {
      state.findings.push(
        tableFinding(
          "shape",
          `Key "${key}" is declared more than once in archetypes.json.`,
        ),
      );
    }
    if (state.stack.length === 1 && key === "archetypes") {
      top.pendingArchetypesKey = true;
    }
    return;
  }
  top.seen.add(key);
  if (state.stack.length === 1 && key === "archetypes") {
    top.pendingArchetypesKey = true;
  }
}

function stepPunctuation(ch: string, state: ScannerState): boolean {
  const top = state.stack.at(-1);
  if (ch === "{") {
    const inArchetypes =
      state.stack.length === 1 && top?.pendingArchetypesKey === true;
    if (top !== undefined) top.pendingArchetypesKey = false;
    state.stack.push({
      kind: "object",
      inArchetypes,
      seen: new Set(),
      expectKey: true,
      pendingArchetypesKey: false,
    });
    return true;
  }
  if (ch === "[") {
    if (top !== undefined) top.pendingArchetypesKey = false;
    state.stack.push({
      kind: "array",
      inArchetypes: false,
      seen: new Set(),
      expectKey: false,
      pendingArchetypesKey: false,
    });
    return true;
  }
  if (ch === "}" || ch === "]") {
    state.stack.pop();
    return true;
  }
  if (ch === "," && top?.kind === "object") {
    top.expectKey = true;
    top.pendingArchetypesKey = false;
    return true;
  }
  if (ch === ":" && top !== undefined) {
    top.expectKey = false;
    return true;
  }
  return false;
}

export function duplicateArchetypeKeyFindings(
  rawText: string,
): ArchetypeTableFinding[] {
  const state: ScannerState = { stack: [], findings: [] };
  let index = 0;
  while (index < rawText.length) {
    index = nextNonSpace(rawText, index);
    if (index >= rawText.length) break;
    const ch = rawText[index] ?? "";
    if (stepPunctuation(ch, state)) {
      index += 1;
      continue;
    }
    if (ch === '"') {
      const end = readJsonStringEnd(rawText, index);
      const top = state.stack.at(-1);
      if (top?.kind === "object" && top.expectKey) {
        handleObjectKey(rawText.slice(index, end), state, top);
      }
      index = end;
      continue;
    }
    index += 1;
  }
  return state.findings;
}

function collectObjectTextFindings(
  entries: readonly [string, unknown][],
  path: string,
): ArchetypeTableFinding[] {
  const findings: ArchetypeTableFinding[] = [];
  const parentPath = path === "" ? archetypeTableFileName : path;
  for (const [key, child] of entries) {
    const keyRefusal = textRefusal(key, parentPath);
    if (keyRefusal !== null) findings.push(tableFinding("shape", keyRefusal));
    const childPath =
      keyRefusal !== null ? parentPath : path === "" ? key : `${path}.${key}`;
    findings.push(...archetypeTextFindings(child, childPath));
  }
  return findings;
}

export function archetypeTextFindings(
  value: unknown,
  path: string,
): ArchetypeTableFinding[] {
  if (typeof value === "string") {
    const refusal = textRefusal(value, path);
    return refusal === null ? [] : [tableFinding("shape", refusal)];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      archetypeTextFindings(item, `${path}[${String(index)}]`),
    );
  }
  if (typeof value === "object" && value !== null) {
    return collectObjectTextFindings(Object.entries(value), path);
  }
  return [];
}
