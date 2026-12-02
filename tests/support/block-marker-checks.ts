import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  NoteRead,
  NoteSurface,
  NoteSurfaceFactory,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import {
  endMarker,
  generatedRecordId,
  startMarker,
} from "./block-marker-notes.ts";
import type {
  ExpectedMarkedBlock,
  GeneratedNote,
  GeneratedSection,
} from "./block-marker-notes.ts";
import { ingestionWiki, personNote } from "./ingestion-wiki.ts";

export const markerNotePath = "wiki/people/ada-example.md";

export type MarkerWiki = {
  readonly wiki: string;
  readonly notePath: string;
};

export function markerWiki(): MarkerWiki {
  const wiki = ingestionWiki({
    notes: { [markerNotePath]: personNote(generatedRecordId) },
  });
  return { wiki, notePath: join(wiki, markerNotePath) };
}

function splitKeepingEndings(text: string): readonly string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

async function readNote(
  surface: NoteSurface,
  section: string,
): Promise<NoteRead | string> {
  const outcome = await surface.read(generatedRecordId, section);
  if (outcome.kind !== "read") {
    return `read of "${section}" refused: ${outcome.fault.kind}`;
  }
  return outcome.note;
}

async function publishEditOn(
  surface: NoteSurface,
  base: NoteRead,
  edit: readonly SectionEditEntry[],
  intentKey: string,
): Promise<string | null> {
  const prepared = surface.prepare({
    base,
    edit,
    headerFields: [],
    privacy: "normal",
    intentKey,
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  if (prepared.kind !== "ok") {
    return `prepare refused: ${prepared.fault.kind}: ${prepared.fault.repair}`;
  }
  const preflight = await surface.preflight(prepared.prepared);
  if (preflight.kind !== "ok") return `preflight refused`;
  const published = await surface.publish(prepared.prepared, {
    operationId: `op-${intentKey}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  return published.kind === "written" ? null : `publish ${published.kind}`;
}

function sectionReadFailures(
  note: GeneratedNote,
  section: GeneratedSection,
  read: NoteRead,
): string[] {
  const label = `note ${String(note.index)} "${section.heading}"`;
  const failures: string[] = [];
  const expectedBlocks = section.blocks.map((block) => [
    block.key,
    block.plain,
  ]);
  const actualBlocks = read.blocks.map((block) => [block.key, block.plain]);
  if (JSON.stringify(actualBlocks) !== JSON.stringify(expectedBlocks)) {
    failures.push(
      `${label}: blocks ${JSON.stringify(actualBlocks)} differ from ${JSON.stringify(expectedBlocks)}`,
    );
  }
  const expectedFindings = section.faults
    .map((fault) => `${fault.findingKind}:${fault.key}`)
    .toSorted();
  const actualFindings = read.findings
    .map((finding) => `${finding.kind}:${finding.block ?? "(none)"}`)
    .toSorted();
  if (JSON.stringify(actualFindings) !== JSON.stringify(expectedFindings)) {
    failures.push(
      `${label}: findings ${JSON.stringify(actualFindings)} differ from ${JSON.stringify(expectedFindings)}`,
    );
  }
  for (const fault of section.faults) {
    if (read.blocks.some((block) => block.key === fault.key)) {
      failures.push(`${label}: faulted key "${fault.key}" read as a block`);
    }
  }
  return failures;
}

async function faultedKeyRefusalFailures(
  surface: NoteSurface,
  note: GeneratedNote,
  section: GeneratedSection,
  read: NoteRead,
  notePath: string,
): Promise<string[]> {
  const failures: string[] = [];
  for (const fault of section.faults) {
    const prepared = surface.prepare({
      base: read,
      edit: [
        ...read.blocks.map((block) => ({ kind: "keep" as const, block })),
        {
          kind: "put",
          block: {
            key: fault.key,
            plain: `### ${fault.key}\nCommand text.`,
            appearance: { kind: "draft" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: `fault-${String(note.index)}-${fault.key}`,
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    if (
      prepared.kind !== "refused" ||
      prepared.fault.kind !== "invalid-edit" ||
      !prepared.fault.repair.includes(fault.key)
    ) {
      failures.push(
        `note ${String(note.index)}: put of faulted key "${fault.key}" (${fault.kind}) was not refused naming the key`,
      );
    }
  }
  if (readFileSync(notePath, "utf8") !== note.text) {
    failures.push(`note ${String(note.index)}: refused puts changed the note`);
  }
  return failures;
}

function ownerBytesAroundInterior(
  note: GeneratedNote,
  block: ExpectedMarkedBlock,
  afterText: string,
): string | null {
  const before = splitKeepingEndings(note.text);
  const after = splitKeepingEndings(afterText);
  const prefix = before.slice(0, block.interiorStart);
  const suffix = before.slice(block.interiorEnd);
  const afterPrefix = after.slice(0, prefix.length);
  const afterSuffix = after.slice(after.length - suffix.length);
  if (
    after.length <= prefix.length + suffix.length ||
    afterPrefix.join("") !== prefix.join("") ||
    afterSuffix.join("") !== suffix.join("")
  ) {
    return `note ${String(note.index)}: a put to "${block.key}" changed bytes outside its markers`;
  }
  return null;
}

async function existingKeyPutFailures(
  surface: NoteSurface,
  note: GeneratedNote,
  section: GeneratedSection,
  read: NoteRead,
  notePath: string,
): Promise<string[]> {
  const target = section.blocks[0];
  if (target === undefined) return [];
  const plain = `### ${target.key}\nRewritten by note ${String(note.index)}.`;
  const edit: SectionEditEntry[] = read.blocks.map((block) =>
    block.key === target.key
      ? {
          kind: "put",
          block: { key: target.key, plain, appearance: { kind: "draft" } },
        }
      : { kind: "keep", block },
  );
  const refused = await publishEditOn(
    surface,
    read,
    edit,
    `existing-${String(note.index)}`,
  );
  if (refused !== null) {
    return [`note ${String(note.index)}: put to "${target.key}": ${refused}`];
  }
  const failures: string[] = [];
  const owner = ownerBytesAroundInterior(
    note,
    target,
    readFileSync(notePath, "utf8"),
  );
  if (owner !== null) failures.push(owner);
  const reread = await readNote(surface, section.heading);
  if (typeof reread === "string") return [...failures, reread];
  const written = reread.blocks.find((block) => block.key === target.key);
  if (written?.plain !== plain) {
    failures.push(
      `note ${String(note.index)}: "${target.key}" read back ${JSON.stringify(written?.plain ?? null)}`,
    );
  }
  return failures;
}

function withoutInsertedRun(
  before: readonly string[],
  after: readonly string[],
  key: string,
): boolean {
  const start = after.findIndex((line) => line.trimEnd() === startMarker(key));
  const end = after.findIndex((line) => line.trimEnd() === endMarker(key));
  if (start === -1 || end < start) return false;
  const rest = [...after.slice(0, start), ...after.slice(end + 1)];
  const blankAt = (index: number) =>
    rest[index] !== undefined && rest[index].trim() === "";
  const candidates: number[][] = [[], [start - 1], [start], [start - 1, start]];
  return candidates.some((removed) => {
    if (!removed.every(blankAt)) return false;
    const kept = rest.filter((_, index) => !removed.includes(index));
    return kept.join("") === before.join("");
  });
}

async function newKeyPutFailures(
  surface: NoteSurface,
  note: GeneratedNote,
  section: GeneratedSection,
  notePath: string,
): Promise<string[]> {
  writeFileSync(notePath, note.text);
  const read = await readNote(surface, section.heading);
  if (typeof read === "string") return [read];
  const key = `New ${String(note.index)} key`;
  const refused = await publishEditOn(
    surface,
    read,
    [
      ...read.blocks.map((block) => ({ kind: "keep" as const, block })),
      {
        kind: "put",
        block: {
          key,
          plain: `### ${key}\nAdded text.`,
          appearance: { kind: "command", writtenOn: "2026-12-01" },
        },
      },
    ],
    `new-${String(note.index)}`,
  );
  if (refused !== null) {
    return [`note ${String(note.index)}: put of new key: ${refused}`];
  }
  const after = splitKeepingEndings(readFileSync(notePath, "utf8"));
  return withoutInsertedRun(splitKeepingEndings(note.text), after, key)
    ? []
    : [`note ${String(note.index)}: a new block changed owner bytes`];
}

export async function markerGrammarFailures(
  surfaceFor: NoteSurfaceFactory,
  wiki: MarkerWiki,
  notes: readonly GeneratedNote[],
): Promise<readonly string[]> {
  const surface = surfaceFor({ wikiRoot: wiki.wiki, families: ["person"] });
  const failures: string[] = [];
  for (const note of notes) {
    writeFileSync(wiki.notePath, note.text);
    for (const section of note.sections) {
      const read = await readNote(surface, section.heading);
      if (typeof read === "string") {
        failures.push(`note ${String(note.index)}: ${read}`);
        continue;
      }
      failures.push(...sectionReadFailures(note, section, read));
      failures.push(
        ...(await faultedKeyRefusalFailures(
          surface,
          note,
          section,
          read,
          wiki.notePath,
        )),
      );
    }
    const writable = note.sections.find((section) => section.blocks.length > 0);
    if (writable !== undefined) {
      const read = await readNote(surface, writable.heading);
      if (typeof read !== "string") {
        failures.push(
          ...(await existingKeyPutFailures(
            surface,
            note,
            writable,
            read,
            wiki.notePath,
          )),
        );
      }
    }
    const last = note.sections[note.sections.length - 1];
    if (last !== undefined) {
      failures.push(
        ...(await newKeyPutFailures(surface, note, last, wiki.notePath)),
      );
    }
  }
  return failures;
}
