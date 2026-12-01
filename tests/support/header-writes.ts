import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { firstStoreId } from "./ingestion-wiki.ts";
import { personNoteFiles, personNoteWikiRoot } from "./person-note.ts";
import { testFolder } from "./test-folder.ts";

export const fixtureCommandIdentity = "fixture-wiki.fixture-block.put";

export function personHeaderWiki(prefix = "header-write-wiki-"): string {
  const folder = testFolder(prefix);
  cpSync(personNoteWikiRoot, folder, { recursive: true });
  writeFileSync(
    join(folder, "item-store-id.json"),
    JSON.stringify({ version: 1, storeId: firstStoreId }),
  );
  const tablePath = join(folder, "family-table.json");
  const rawTable = readFileSync(tablePath, "utf8");
  const updatedTable = rawTable
    .replaceAll(
      '"writer": "chapter apply"',
      `"writer": "${fixtureCommandIdentity}"`,
    )
    .replaceAll('"writer": "nightly"', `"writer": "${fixtureCommandIdentity}"`);
  writeFileSync(tablePath, updatedTable);
  const archetypesPath = join(folder, "archetypes.json");
  const rawArchetypes = readFileSync(archetypesPath, "utf8");
  writeFileSync(
    archetypesPath,
    rawArchetypes.replaceAll(
      '"writer": "nightly"',
      `"writer": "${fixtureCommandIdentity}"`,
    ),
  );
  return folder;
}

export function baseAdaHeaderFields(): Record<string, unknown> {
  return {
    family: "person",
    summary: "Ada is a friend from the climbing gym.",
    created: "2026-01-10",
    tags: ["wiki", "people"],
    record_id: "person_ada_mercer",
    contact_sources: ["apple:ada-mercer"],
    updated: "2027-02-01",
    status: "active",
    relationship_types: ["friend"],
    next_time: "2027-03-05 · Coffee",
    chapter_closes: "2027-04-01",
    ask_about: ["New route"],
  };
}

export function createAdaSurface(
  wikiRoot: string | undefined,
  headerFields: Record<string, unknown> = baseAdaHeaderFields(),
  locationLabel: string = personNoteFiles.ada,
) {
  return memoryNoteSurface({
    ...(wikiRoot === undefined ? {} : { wikiRoot }),
    adapterKeys: true,
    records: [
      {
        recordId: "person_ada_mercer",
        family: "person",
        location: { label: locationLabel, href: null },
        title: "Ada Mercer",
        headerFields,
        sections: { "Fixture blocks": [] },
      },
    ],
  });
}
