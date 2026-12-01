import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseJsonRecord,
  readObject,
  readString,
  readStringArray,
} from "./json.ts";
import { root } from "./wiki.ts";

export const personNoteWikiRoot = join(root, "tests/fixtures/person-note-wiki");

export const personNoteFiles = {
  ada: "wiki/people/ada-mercer.md",
  partner: "wiki/people/sam-okafor.md",
  parent: "wiki/people/clara-holloway.md",
} as const;

export const newPersonNoteFile = "wiki/people/bea.md";

export const allPersonNoteFiles: readonly string[] = [
  personNoteFiles.ada,
  personNoteFiles.partner,
  personNoteFiles.parent,
  newPersonNoteFile,
];

export const sampleArchetypeNames: readonly string[] = [
  "friend",
  "partner",
  "parent",
  "care",
  "work",
];

export const shortMonthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const fullMonthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export type ChapterLength = "monthly" | "quarterly";

export type CalloutBlock = {
  readonly kind: string;
  readonly foldable: boolean;
  readonly title: string;
  readonly bodyLines: readonly string[];
  readonly blockId: string | null;
};

type ArchetypeExtra = {
  readonly name: string;
  readonly means: string;
  readonly valueType: string;
  readonly required: boolean;
  readonly writer: string;
  readonly maxLength?: number;
};

type ArchetypeEntry = {
  readonly chapterLength: string;
  readonly privacyLevel: string;
  readonly cues: readonly string[];
  readonly sections: readonly string[];
  readonly extras?: readonly ArchetypeExtra[];
  readonly lens?: {
    readonly book: string;
    readonly author: string;
    readonly grounding?: string;
  };
};

export type ArchetypeTable = {
  readonly lensWording: string;
  readonly relationshipDefaults: Readonly<Record<string, readonly string[]>>;
  readonly archetypes: Readonly<Record<string, ArchetypeEntry>>;
};

export function readPersonNote(relativePath: string): string {
  return readFileSync(join(personNoteWikiRoot, relativePath), "utf8");
}

function extractFrontMatterBlock(text: string): string {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (match?.[1] === undefined) {
    throw new Error("Expected YAML front matter block.");
  }
  return match[1];
}

export function frontMatterKeyOrder(text: string): string[] {
  const block = extractFrontMatterBlock(text);
  const keys: string[] = [];
  for (const line of block.split("\n")) {
    const match = /^([a-z][a-z0-9_]*):/.exec(line);
    if (match?.[1] !== undefined) keys.push(match[1]);
  }
  return keys;
}

export function parseFrontMatterRecord(text: string): Record<string, unknown> {
  const parsed: unknown = Bun.YAML.parse(extractFrontMatterBlock(text));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Expected front matter YAML mapping.");
  }
  return Object.fromEntries(Object.entries(parsed));
}

export function noteBody(text: string): string {
  return text.replace(/^---\n[\s\S]*?\n---\n/, "");
}

export function extractH2Section(text: string, heading: string): string {
  const body = noteBody(text);
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line === `## ${heading}`);
  if (start === -1) return "";
  const collected: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.startsWith("## ")) break;
    collected.push(line);
  }
  return collected.join("\n").trim();
}

function readCalloutAt(
  lines: readonly string[],
  startIndex: number,
  header: RegExpExecArray,
): { readonly block: CalloutBlock; readonly nextIndex: number } {
  const kind = header[1] ?? "";
  const foldable = header[2] === "-";
  const title = header[3] ?? "";
  const bodyLines: string[] = [];
  let index = startIndex + 1;
  while (index < lines.length && (lines[index] ?? "").startsWith(">")) {
    const raw = lines[index] ?? "";
    bodyLines.push(raw === ">" ? "" : raw.slice(2));
    index += 1;
  }
  const hasBlockId =
    (lines[index] ?? "") === "" &&
    /^\^[cv]-[0-9-]+$/.test(lines[index + 1] ?? "");
  const blockId = hasBlockId ? (lines[index + 1] ?? null) : null;
  const nextIndex = hasBlockId ? index + 2 : index;
  return { block: { kind, foldable, title, bodyLines, blockId }, nextIndex };
}

export function parseCalloutBlocks(sectionText: string): CalloutBlock[] {
  const lines = sectionText.split("\n");
  const blocks: CalloutBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const header = /^> \[!([a-z]+)\](-?) (.+)$/.exec(lines[index] ?? "");
    if (header === null) {
      index += 1;
      continue;
    }
    const parsed = readCalloutAt(lines, index, header);
    blocks.push(parsed.block);
    index = parsed.nextIndex;
  }
  return blocks;
}

export function approvedChaptersWithRecalledIdeas(
  noteText: string,
): readonly string[] {
  const blocks = parseCalloutBlocks(extractH2Section(noteText, "Relationship"));
  const matches: string[] = [];
  for (const block of blocks) {
    const isApproved = block.kind === "success" && block.foldable;
    if (!isApproved) continue;
    const hasRecalled = block.bodyLines.some((line) =>
      /^Recalled ideas:/i.test(line),
    );
    if (hasRecalled) matches.push(block.title);
  }
  return matches;
}

export function recalledIdeasInDraft(noteText: string): readonly string[] {
  const blocks = parseCalloutBlocks(extractH2Section(noteText, "Relationship"));
  const draft = blocks.find(
    (block) => block.kind === "example" && block.foldable,
  );
  if (draft === undefined) return [];
  const line = draft.bodyLines.find((entry) =>
    entry.startsWith("Recalled ideas: "),
  );
  if (line === undefined) return [];
  return line
    .slice("Recalled ideas: ".length)
    .replace(/\.$/, "")
    .split(";")
    .map((idea) => idea.trim())
    .filter((idea) => idea !== "");
}

function readArchetypeExtras(
  raw: unknown,
  prefix: string,
): readonly ArchetypeExtra[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error(`Expected array at ${prefix}.`);
  return raw.map((item, index) =>
    readObject(item, `${prefix}[${String(index)}]`, (record, path) => ({
      name: readString(record["name"], `${path}.name`),
      means: readString(record["means"], `${path}.means`),
      valueType: readString(record["valueType"], `${path}.valueType`),
      required: Boolean(record["required"]),
      writer: readString(record["writer"], `${path}.writer`),
      ...(typeof record["maxLength"] === "number"
        ? { maxLength: record["maxLength"] }
        : {}),
    })),
  );
}

export function loadArchetypeTable(): ArchetypeTable {
  const raw = readFileSync(join(personNoteWikiRoot, "archetypes.json"), "utf8");
  const parsed = parseJsonRecord(raw, "archetypes.json");
  const lensWording = readString(
    parsed["lensWording"],
    "archetypes.lensWording",
  );
  const defaultsRecord = readObject(
    parsed["relationshipDefaults"],
    "relationshipDefaults",
    (record) => record,
  );
  const relationshipDefaults: Record<string, readonly string[]> = {};
  for (const [key, value] of Object.entries(defaultsRecord)) {
    relationshipDefaults[key] = readStringArray(
      value,
      `relationshipDefaults.${key}`,
    );
  }
  const archetypesRecord = readObject(
    parsed["archetypes"],
    "archetypes",
    (record) => record,
  );
  const archetypes: Record<string, ArchetypeEntry> = {};
  for (const [name, entry] of Object.entries(archetypesRecord)) {
    archetypes[name] = readObject(entry, `archetypes.${name}`, (record) => {
      const rawLens = record["lens"];
      const lens =
        rawLens === undefined
          ? undefined
          : readObject(rawLens, `archetypes.${name}.lens`, (lensRecord) => ({
              book: readString(
                lensRecord["book"],
                `archetypes.${name}.lens.book`,
              ),
              author: readString(
                lensRecord["author"],
                `archetypes.${name}.lens.author`,
              ),
              ...(typeof lensRecord["grounding"] === "string"
                ? { grounding: lensRecord["grounding"] }
                : {}),
            }));
      const extras = readArchetypeExtras(
        record["extras"],
        `archetypes.${name}.extras`,
      );
      return {
        chapterLength: readString(
          record["chapterLength"],
          `archetypes.${name}.chapterLength`,
        ),
        privacyLevel: readString(
          record["privacyLevel"],
          `archetypes.${name}.privacyLevel`,
        ),
        cues: readStringArray(record["cues"], `archetypes.${name}.cues`),
        sections: readStringArray(
          record["sections"],
          `archetypes.${name}.sections`,
        ),
        ...(extras === undefined ? {} : { extras }),
        ...(lens === undefined ? {} : { lens }),
      };
    });
  }
  return { lensWording, relationshipDefaults, archetypes };
}

export function composedArchetypesFor(
  frontMatter: Record<string, unknown>,
  table: ArchetypeTable,
): string[] {
  const explicit = frontMatter["archetypes"];
  if (Array.isArray(explicit) && explicit.length > 0) {
    return readStringArray(explicit, "archetypes");
  }
  const relationships = Array.isArray(frontMatter["relationship_types"])
    ? readStringArray(frontMatter["relationship_types"], "relationship_types")
    : [];
  const resolved: string[] = [];
  for (const rel of relationships) {
    for (const archetype of table.relationshipDefaults[rel] ?? []) {
      if (!resolved.includes(archetype)) resolved.push(archetype);
    }
  }
  return resolved;
}

export function turnOrderCuesFor(
  archetypeNames: readonly string[],
  table: ArchetypeTable,
): string[] {
  const cueLists = archetypeNames.map(
    (name) => table.archetypes[name]?.cues ?? [],
  );
  const maxLength = Math.max(0, ...cueLists.map((list) => list.length));
  const ordered: string[] = [];
  for (let turn = 0; turn < maxLength; turn += 1) {
    for (const list of cueLists) {
      const cue = list[turn];
      if (cue !== undefined && !ordered.includes(cue)) {
        ordered.push(cue);
      }
    }
  }
  return ordered;
}

export function collectYamlStringsAndKeys(
  value: unknown,
  bucket: string[],
): void {
  if (typeof value === "string") {
    bucket.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectYamlStringsAndKeys(item, bucket);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, nested] of Object.entries(value)) {
      bucket.push(key);
      collectYamlStringsAndKeys(nested, bucket);
    }
  }
}

function parseChapterKey(
  key: string,
): { readonly year: number; readonly month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

function expectedChapterLabel(
  key: string,
  chapterLength: ChapterLength,
): string | null {
  const parsed = parseChapterKey(key);
  if (parsed === null) return null;
  if (chapterLength === "monthly") {
    return `${key} ${fullMonthNames[parsed.month - 1] ?? ""}`;
  }
  if ((parsed.month - 1) % 3 !== 0) return null;
  const quarter = (parsed.month - 1) / 3 + 1;
  const startShort = shortMonthNames[parsed.month - 1] ?? "";
  const endShort = shortMonthNames[parsed.month + 1] ?? "";
  return `${key} Q${String(quarter)} ${startShort} to ${endShort}`;
}

function expectedDraftTitle(
  key: string,
  chapterLength: ChapterLength,
): string | null {
  const parsed = parseChapterKey(key);
  const label = expectedChapterLabel(key, chapterLength);
  if (parsed === null || label === null) return null;
  const nextMonth =
    chapterLength === "monthly"
      ? (parsed.month % 12) + 1
      : ((parsed.month + 2) % 12) + 1;
  return `${label} · draft, closes 1 ${shortMonthNames[nextMonth - 1] ?? ""}`;
}

export function parseStrictChapterTitle(
  title: string,
  chapterLength: ChapterLength,
): { readonly key: string; readonly momentTitle: string } | null {
  const match = /^(\d{4}-\d{2}) .+ · (.+)$/.exec(title);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const label = expectedChapterLabel(match[1], chapterLength);
  if (label === null || title !== `${label} · ${match[2]}`) return null;
  return { key: match[1], momentTitle: match[2] };
}

export function parseStrictDraftTitle(
  title: string,
  chapterLength: ChapterLength,
): string | null {
  const match = /^(\d{4}-\d{2}) /.exec(title);
  if (match?.[1] === undefined) return null;
  const expected = expectedDraftTitle(match[1], chapterLength);
  if (expected === null || title !== expected) return null;
  return match[1];
}

export function effectiveChapterLengthFor(
  frontMatter: Record<string, unknown>,
  archetypes: readonly string[],
  archetypeTable: ArchetypeTable,
): ChapterLength {
  const override = frontMatter["chapter_length"];
  if (override === "monthly" || override === "quarterly") return override;
  const hasMonthly = archetypes.some(
    (name) => archetypeTable.archetypes[name]?.chapterLength === "monthly",
  );
  return hasMonthly ? "monthly" : "quarterly";
}

export function expectedApprovedChapterKeys(
  draftKey: string,
  chapterLength: ChapterLength,
): string[] {
  const parsed = parseChapterKey(draftKey);
  if (parsed === null) return [];
  const step = chapterLength === "monthly" ? 1 : 3;
  const keys: string[] = [];
  for (let month = parsed.month - step; month >= 1; month -= step) {
    keys.push(`${String(parsed.year)}-${String(month).padStart(2, "0")}`);
  }
  return keys;
}

export function expectedVolumeYears(
  created: string,
  draftKey: string,
): string[] {
  const createdYear = Number(created.slice(0, 4));
  const draftYear = Number(draftKey.slice(0, 4));
  const years: string[] = [];
  for (let year = draftYear - 1; year >= createdYear; year -= 1) {
    years.push(String(year));
  }
  return years;
}
