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

export type CalloutBlock = {
  readonly kind: string;
  readonly foldable: boolean;
  readonly title: string;
  readonly bodyLines: readonly string[];
  readonly blockId: string | null;
};

type ArchetypeEntry = {
  readonly chapterLength: string;
  readonly privacyLevel: string;
  readonly cues: readonly string[];
  readonly sections: readonly string[];
  readonly lens?: {
    readonly book: string;
    readonly author: string;
    readonly grounding?: string;
  };
};

type ArchetypeTable = {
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
  const relationships = Array.isArray(frontMatter["relationship"])
    ? readStringArray(frontMatter["relationship"], "relationship")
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
