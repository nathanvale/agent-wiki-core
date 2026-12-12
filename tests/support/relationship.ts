import { expect } from "bun:test";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { fixtureWiki } from "../fixtures/consumer.ts";
import type { FamilyCheckOutcome } from "./seal-check.ts";
import { readFamilyCheckOutcome } from "./seal-check.ts";

export const relationshipPersonTable = {
  baseTag: "example-wiki",
  discoveryTags: ["people"],
  tagLimit: 2,
  summaryMaxLength: 200,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/inbox/"],
  noteNames: "any",
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [
        {
          name: "archetypes",
          valueType: "list",
          required: false,
          writer: "owner",
        },
        {
          name: "chapter_length",
          valueType: "enum",
          values: ["monthly", "quarterly"],
          required: false,
          writer: "owner",
        },
        {
          name: "relationship_types",
          valueType: "list",
          required: false,
        },
      ],
      headings: [
        { name: "Context", hint: "Say who this person is.", optional: false },
        {
          name: "Current relationship context",
          hint: "Key context for relating to this person.",
          optional: true,
        },
        {
          name: "Relationship",
          hint: "Describe what happens between you, never the person. Omit this section if empty.",
          optional: true,
        },
        { name: "Evidence", hint: "Link the evidence.", optional: false },
        {
          name: "My notes",
          hint: "Dated personal notes.",
          optional: true,
        },
      ],
    },
  ],
};

export const defaultRelationshipSettings: RelationshipSettings = {
  sectionHeading: "Relationship",
  labelWords: ["toxic", "flaky", "high-maintenance"],
  toneWords: ["curt", "cold", "angry"],
  writtenSources: ["chat", "mail"],
  emptyHeadings: ["Current relationship context"],
};

export const defaultCombinedRelationshipSettings: RelationshipSettings = {
  ...defaultRelationshipSettings,
  timeZone: "Europe/Lisbon",
  reflectionSource: "reflection",
  reflectionKind: "own-words",
};

export function relationshipPersonNote(options: {
  readonly recordId?: string;
  readonly currentContext?: string;
  readonly relationship?: string;
  readonly myNotes?: string;
  readonly extraContext?: string;
}): string {
  const lines = [
    "---",
    "family: person",
    'title: "Ada Mercer"',
    'summary: "Ada coordinates community garden plots."',
    'created: "2026-10-01"',
    "tags: [example-wiki]",
    ...(options.recordId === undefined
      ? []
      : [`record_id: "${options.recordId}"`]),
    "---",
    "",
    "# Ada Mercer",
    "",
    "## Context",
    "",
    options.extraContext ?? "Neighbour who runs the shared tool shed.",
  ];
  if (options.currentContext !== undefined) {
    lines.push(
      "",
      "## Current relationship context",
      "",
      options.currentContext,
    );
  }
  if (options.relationship !== undefined) {
    lines.push("", "## Relationship", "", options.relationship);
  }
  lines.push("", "## Evidence", "", "- Garden notes from October 2026.");
  if (options.myNotes !== undefined) {
    lines.push("", "## My notes", "", options.myNotes);
  }
  return `${lines.join("\n")}\n`;
}

export async function runInProcessFamilyCheckOutcome(
  wiki: string,
  relationship?: RelationshipSettings,
): Promise<FamilyCheckOutcome> {
  const cli = fixtureWiki({
    environment: {},
    ingestion: false,
    ...(relationship === undefined ? {} : { relationship }),
  });
  const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(run.kind).toBe("envelope");
  if (run.kind !== "envelope") {
    throw new Error("Expected envelope from in-process family check.");
  }
  expect(run.exitCode, run.envelope.message).toBe(0);
  return readFamilyCheckOutcome(run.envelope.result.data);
}

export async function runInProcessFamilyCheck(
  wiki: string,
  relationship?: RelationshipSettings,
) {
  return (await runInProcessFamilyCheckOutcome(wiki, relationship)).findings;
}
