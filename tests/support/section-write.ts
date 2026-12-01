import { expect } from "bun:test";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { MemoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type {
  BlockReplacement,
  HeaderFieldWrite,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import type { fixtureWiki } from "../fixtures/consumer.ts";

export function makePersonSurface(
  publication: "atomic-file" | "recoverable-steps",
  headerFields: Readonly<Record<string, unknown>> = {
    family: "person",
    status: "active",
  },
): MemoryNoteSurface {
  return memoryNoteSurface({
    profile: { publication },
    adapterKeys: true,
    records: [
      {
        recordId: "person_ada_example",
        family: "person",
        location: { label: "wiki/people/ada.md", href: null },
        title: "Ada Example",
        headerFields,
        sections: { "Fixture blocks": [] },
      },
    ],
  });
}

export async function runSectionWrite(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  options: {
    readonly commandIdentity: string;
    readonly operationId: string;
    readonly puts: readonly BlockReplacement[];
    readonly fields?: Readonly<Record<string, string>>;
    readonly headerFields?: readonly HeaderFieldWrite[];
  },
) {
  const access = cli.sectionAccessFor(wiki);
  const read = await readSection(
    access,
    "person_ada_example",
    "Fixture blocks",
  );
  expect(read.kind).toBe("read");
  if (read.kind !== "read") {
    throw new Error("Expected section read to succeed.");
  }
  const putByKey = new Map(options.puts.map((block) => [block.key, block]));
  const edit: SectionEditEntry[] = [];
  const placed = new Set<string>();
  for (const existing of read.section.note.blocks) {
    const replacement = putByKey.get(existing.key);
    if (replacement !== undefined) {
      edit.push({ kind: "put", block: replacement });
      placed.add(existing.key);
    } else {
      edit.push({ kind: "keep", block: existing });
    }
  }
  for (const block of options.puts) {
    if (!placed.has(block.key)) {
      edit.push({ kind: "put", block });
    }
  }
  const prepared = publishSection(access, {
    base: read.section,
    edit,
    headerFields: options.headerFields ?? [],
    fields: options.fields ?? {},
    privacy: "normal",
    commandIdentity: options.commandIdentity,
  });
  if (prepared.kind === "refused") {
    return prepared;
  }
  const preflight = await prepared.publication.preflight();
  if (preflight.kind === "refused") {
    return preflight;
  }
  const outcome = await prepared.publication.commit({
    operationId: options.operationId,
  });
  return { kind: "committed" as const, outcome };
}
