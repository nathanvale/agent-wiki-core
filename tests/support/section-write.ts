import { expect } from "bun:test";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type {
  BlockReplacement,
  HeaderFieldWrite,
  ObservedBlock,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import type { fixtureWiki } from "../fixtures/consumer.ts";

function buildSectionEdit(
  blocks: readonly ObservedBlock[],
  puts: readonly BlockReplacement[],
  removeKeys: readonly string[],
  putOrder: "in-place" | "after-keeps",
): SectionEditEntry[] {
  const putByKey = new Map(puts.map((block) => [block.key, block]));
  const removed = new Set(removeKeys);
  const edit: SectionEditEntry[] = [];
  const placed = new Set<string>();
  for (const existing of blocks) {
    if (removed.has(existing.key)) continue;
    const replacement = putByKey.get(existing.key);
    if (replacement === undefined) {
      edit.push({ kind: "keep", block: existing });
    } else if (putOrder === "in-place") {
      edit.push({ kind: "put", block: replacement });
      placed.add(existing.key);
    }
  }
  for (const block of puts) {
    if (!placed.has(block.key)) {
      edit.push({ kind: "put", block });
    }
  }
  return edit;
}

export async function runSectionWrite(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  options: {
    readonly commandIdentity: string;
    readonly operationId: string;
    readonly puts: readonly BlockReplacement[];
    readonly removeKeys?: readonly string[];
    readonly fields?: Readonly<Record<string, string>>;
    readonly headerFields?: readonly HeaderFieldWrite[];
    readonly putOrder?: "in-place" | "after-keeps";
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
  const edit = buildSectionEdit(
    read.section.note.blocks,
    options.puts,
    options.removeKeys ?? [],
    options.putOrder ?? "in-place",
  );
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
