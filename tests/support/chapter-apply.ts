import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NoteSurfaceFactory } from "agent-wiki-core/notes";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { pushBatchInProcess } from "./chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  draftAuditClock,
  draftAuditClosingDay,
  readPlanStems,
  writeDraftFile,
} from "./draft-audit.ts";
import { familyWikiFixture } from "./family-wiki.ts";
import { firstStoreId, newStateHome } from "./ingestion-wiki.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

const chapterApplyPersonTable = {
  baseTag: "wiki",
  discoveryTags: ["people"],
  tagLimit: 2,
  summaryRequired: true,
  summaryMaxLength: 200,
  createdRequired: true,
  unfiledFolder: null,
  familyFreeFolders: [],
  reservedFamilies: {},
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      recordIdRequired: true,
      contactBase: true,
      familyFields: [
        {
          name: "updated",
          valueType: "date",
          required: false,
          writer: "chapter apply",
        },
        {
          name: "status",
          valueType: "text",
          required: true,
          values: ["active", "archived"],
          writer: "owner",
          value: "active",
        },
        {
          name: "relationship_types",
          valueType: "list",
          required: false,
          pattern: "^[a-z][a-z_-]*$",
          writer: "contacts",
        },
        {
          name: "last_chapter",
          valueType: "text",
          required: false,
          pattern: "^\\d{4}-(0[1-9]|1[0-2])$",
          writer: "chapter apply",
        },
        {
          name: "chapter_closes",
          valueType: "date",
          required: false,
          writer: "nightly",
        },
      ],
      headings: [
        { name: "Relationship", optional: true },
        { name: "My notes", optional: true },
      ],
    },
  ],
};

export function chapterApplyPersonNote(
  options: {
    readonly recordId?: string;
    readonly summary?: string;
    readonly updated?: string;
    readonly lastChapter?: string;
    readonly chapterCloses?: string;
    readonly relationship?: string;
  } = {},
): string {
  const lines = [
    "---",
    "family: person",
    'summary: "' +
      (options.summary ?? "Ada is a friend from the allotment garden.") +
      '"',
    "created: 2026-01-10",
    "tags:",
    "  - wiki",
    "  - people",
    `record_id: ${options.recordId ?? "person_ada"}`,
    "contact_sources:",
    '  - "apple:ada-mercer"',
    ...(options.updated === undefined ? [] : [`updated: ${options.updated}`]),
    "status: active",
    "relationship_types:",
    "  - friend",
    ...(options.lastChapter === undefined
      ? []
      : [`last_chapter: "${options.lastChapter}"`]),
    ...(options.chapterCloses === undefined
      ? []
      : [`chapter_closes: ${options.chapterCloses}`]),
    "---",
    "",
    "# Ada Mercer",
    "",
  ];
  if (options.relationship !== undefined) {
    lines.push("## Relationship", "", options.relationship, "");
  }
  lines.push("## My notes", "", "Shared tool shed key on the porch hook.");
  return `${lines.join("\n")}\n`;
}

export function buildDraftWithFrontMatter(
  summary: string | null,
  blocks: readonly string[],
  options: { readonly heading?: string } = {},
): string {
  const body = buildDraftSection(blocks, { ...options, summary: null });
  if (summary === null) return body;
  return `---\nsummary: "${summary}"\n---\n\n${body}`;
}

export function createChapterApplyCli(options: {
  readonly stateHome: string;
  readonly clock?: string;
  readonly chapterLength?: "monthly" | "quarterly";
  readonly noteSurface?: NoteSurfaceFactory;
}) {
  const clock = options.clock ?? draftAuditClock;
  return fixtureWiki({
    environment: { XDG_STATE_HOME: options.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: options.chapterLength ?? "monthly",
      clock: () => new Date(clock),
    },
    ...(options.noteSurface === undefined
      ? {}
      : { noteSurface: options.noteSurface }),
  });
}

export function createChapterApplyWiki(
  options: { readonly noteText?: string; readonly notePath?: string } = {},
): string {
  const notePath = options.notePath ?? "wiki/people/ada-mercer.md";
  return familyWikiFixture({
    table: chapterApplyPersonTable,
    notes: {
      [notePath]:
        options.noteText ??
        chapterApplyPersonNote({
          chapterCloses: "2026-05-01",
        }),
    },
    extraFiles: {
      "item-store-id.json": `${JSON.stringify({ version: 1, storeId: firstStoreId })}\n`,
    },
  });
}

export async function pushAprilChatBatch(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  record = "person_ada",
): Promise<void> {
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-04-01T00:00:00+01:00",
      through: "2026-05-01T00:00:00+01:00",
    },
    records: [record],
    items: [
      {
        id: "chat-1",
        kind: "interaction",
        record,
        channel: "direct",
        locator: "chat:1",
        occurred: "2026-04-10T10:00:00+01:00",
      },
      {
        id: "chat-2",
        kind: "interaction",
        record,
        channel: "direct",
        locator: "chat:2",
        occurred: "2026-04-12T10:00:00+01:00",
      },
    ],
  });
}

export async function runChapterApplyInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
  record = "person_ada",
) {
  const outcome = await cli.inProcess([
    "chapter",
    "apply",
    "--wiki",
    wiki,
    "--record",
    record,
    "--draft",
    draftPath,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from chapter apply.");
  }
  return outcome;
}

export async function runChapterApplyRepairInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  record = "person_ada",
) {
  const outcome = await cli.inProcess([
    "chapter",
    "apply",
    "--wiki",
    wiki,
    "--record",
    record,
    "--repair",
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from chapter apply --repair.");
  }
  return outcome;
}

export async function setupCleanFirstChapterWiki(
  options: {
    readonly clock?: string;
    readonly summary?: string;
    readonly includeStorySoFar?: boolean;
    readonly recalledIdeas?: string;
  } = {},
) {
  const stateHome = newStateHome();
  const wiki = createChapterApplyWiki();
  const cli = createChapterApplyCli({
    stateHome,
    clock: options.clock ?? draftAuditClock,
  });
  await pushAprilChatBatch(cli, wiki);
  const stems = await readPlanStems(cli, wiki);
  const closingDay = (options.clock ?? draftAuditClock).slice(0, 10);
  const recalledPart =
    options.recalledIdeas === undefined
      ? ""
      : `; recalled ideas ${options.recalledIdeas}`;
  const chapterBlock = buildChapterBlock({
    heading: `${stems.chapterKey} ${stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
    summaryLine: `${stems.summaryStem} · approved by Ada`,
    claims: ["- Observed: We traded tomato seedlings on Saturday morning."],
    provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1${recalledPart}; approved ${closingDay} by Ada`,
  });
  const storySoFarBlock = [
    "### The story so far",
    "",
    "- **Next cue:** Saturday morning at the allotment gate.",
    "provenance: claim evidence 1: chat:1",
  ].join("\n");
  const blocks =
    options.includeStorySoFar === true
      ? [storySoFarBlock, chapterBlock]
      : [chapterBlock];
  const draftSummary =
    options.summary ??
    "Ada is a friend from the allotment who traded tomato seedlings in spring.";
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(draftSummary, blocks),
  );
  return {
    stateHome,
    wiki,
    cli,
    stems,
    closingDay,
    draftSummary,
    draftPath,
    notePath: join(wiki, "wiki/people/ada-mercer.md"),
  };
}

export function overwriteNoteFile(notePath: string, content: string): void {
  writeFileSync(notePath, content, "utf8");
}

export function deleteMarkedBlock(noteText: string, blockKey: string): string {
  const startMarker = `<!-- BEGIN:agent-wiki-core-block ${blockKey} -->`;
  const endMarker = `<!-- END:agent-wiki-core-block ${blockKey} -->`;
  const startIdx = noteText.indexOf(startMarker);
  const endIdx = noteText.indexOf(endMarker);
  expect(startIdx).toBeGreaterThan(-1);
  expect(endIdx).toBeGreaterThan(startIdx);
  const afterEnd = endIdx + endMarker.length;
  if (noteText.slice(afterEnd, afterEnd + 2) === "\n\n") {
    return noteText.slice(0, startIdx) + noteText.slice(afterEnd + 2);
  }
  if (startIdx >= 2 && noteText.slice(startIdx - 2, startIdx) === "\n\n") {
    return noteText.slice(0, startIdx - 2) + noteText.slice(afterEnd);
  }
  return noteText.slice(0, startIdx) + noteText.slice(afterEnd);
}

export { draftAuditClock, draftAuditClosingDay };
