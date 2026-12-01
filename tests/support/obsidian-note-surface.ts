import { expect } from "bun:test";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type {
  NoteRead,
  NoteSurface,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { ingestionWiki, newStateHome, personNote } from "./ingestion-wiki.ts";

const fixturePersonNoteRelativePath = "wiki/people/ada-example.md";

export function setupObsidianFixtureWiki(sectionBody: string) {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({
    notes: {
      [fixturePersonNoteRelativePath]: noteWithSection(
        "person_ada_example",
        "Fixture blocks",
        sectionBody,
      ),
    },
  });
  const noteFullPath = join(wiki, fixturePersonNoteRelativePath);
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    noteSurface: obsidianNoteSurface,
    commandOwnedSections: ["Fixture blocks"],
  });
  return { stateHome, wiki, noteFullPath, cli };
}

export function noteWithSection(
  recordId: string,
  sectionHeading: string,
  sectionBody: string,
  title = "Ada Example",
): string {
  const base = personNote(recordId, title).trimEnd();
  if (sectionBody === "") {
    return `${base}\n\n## ${sectionHeading}\n`;
  }
  return `${base}\n\n## ${sectionHeading}\n\n${sectionBody}\n`;
}

export function noteWithRawBody(
  body: string,
  eol: "\n" | "\r\n" = "\n",
): string {
  return [
    "---",
    "family: person",
    "title: Ada Example",
    "summary: Example person note.",
    "created: 2026-01-01",
    "tags: [wiki]",
    "record_id: person_ada_example",
    "---",
    "",
    body,
    "",
  ].join(eol);
}

export async function publishEdit(
  surface: NoteSurface,
  base: NoteRead,
  edit: readonly SectionEditEntry[],
  intentKey: string,
) {
  const prepared = surface.prepare({
    base,
    edit,
    headerFields: [],
    privacy: "normal",
    intentKey,
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  expect(prepared.kind).toBe("ok");
  if (prepared.kind !== "ok") {
    throw new Error(`prepare refused: ${prepared.fault.kind}`);
  }
  const preflight = await surface.preflight(prepared.prepared);
  expect(preflight.kind).toBe("ok");
  const published = await surface.publish(prepared.prepared, {
    operationId: `op-${intentKey}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  return { prepared: prepared.prepared, published };
}
