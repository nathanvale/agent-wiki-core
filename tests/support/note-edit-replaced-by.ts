import { familyWikiFixture } from "./family-wiki.ts";
import { newStateHome } from "./ingestion-wiki.ts";
import { makeNoteEditCli } from "./note-edit-cli.ts";

const researchTable = {
  baseTag: "example-wiki",
  discoveryTags: ["garden"],
  tagLimit: 4,
  summaryRequired: true,
  summaryMaxLength: 200,
  createdRequired: false,
  noteNames: "dated-title",
  uniqueNoteNames: false,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/free/"],
  families: [
    {
      family: "research",
      folder: "wiki/research/",
      variants: [
        { name: "general", headings: [] },
        { name: "comparison", headings: [] },
      ],
      familyFields: [
        {
          name: "updated",
          value: '"2026-04-01"',
          valueType: "date",
          required: false,
          writer: "owner",
        },
      ],
      headings: [
        { name: "Question", optional: false },
        { name: "Answer", optional: false },
      ],
    },
  ],
};

export const researchTableText = JSON.stringify(researchTable);

export const earlierNotePath = "wiki/research/2026-04-01-compost-bins.md";
export const laterNotePath =
  "wiki/research/2026-05-12-compost-bins-revisited.md";
export const olderTargetPath = "wiki/research/2026-03-01-compost-early.md";
export const noCreatedTargetPath = "wiki/research/compost-undated.md";
export const sharedNoteName = "2026-05-12-compost-bins-revisited.md";
export const sharedFreePath = `wiki/free/${sharedNoteName}`;

export const earlierSeedNote = [
  "---",
  "family: research",
  'title: "Compost Bins"',
  'summary: "Compare timber and plastic compost bins."',
  'created: "2026-04-01"',
  "tags: [example-wiki, garden]",
  "variant: general",
  "record_id: research_compost_bins",
  'updated: "2026-04-01"',
  "---",
  "",
  "## Question",
  "",
  "Which compost bin holds heat through winter?",
  "",
  "## Answer",
  "",
  "Cedar slats hold heat better than thin plastic.",
  "",
].join("\n");

export const earlierNoteWithoutCreated = [
  "---",
  "family: research",
  'title: "Compost Bins"',
  'summary: "Compare timber and plastic compost bins."',
  "tags: [example-wiki, garden]",
  "variant: general",
  "record_id: research_compost_bins",
  'updated: "2026-04-01"',
  "---",
  "",
  "## Question",
  "",
  "Which compost bin holds heat through winter?",
  "",
  "## Answer",
  "",
  "Cedar slats hold heat better than thin plastic.",
  "",
].join("\n");

export const laterSeedNote = [
  "---",
  "family: research",
  'title: "Compost Bins Revisited"',
  'summary: "Updated comparison after one winter."',
  'created: "2026-05-12"',
  "tags: [example-wiki, garden]",
  "variant: general",
  "record_id: research_compost_bins_revisited",
  'updated: "2026-05-12"',
  "---",
  "",
  "## Question",
  "",
  "Which compost bin held heat through winter?",
  "",
  "## Answer",
  "",
  "Insulated cedar held heat best.",
  "",
].join("\n");

export const olderTargetNote = [
  "---",
  "family: research",
  'title: "Compost Early"',
  'summary: "Early compost notes."',
  'created: "2026-03-01"',
  "tags: [example-wiki, garden]",
  "variant: general",
  "record_id: research_compost_early",
  'updated: "2026-03-01"',
  "---",
  "",
  "## Question",
  "",
  "How big should the bin be?",
  "",
  "## Answer",
  "",
  "One cubic metre.",
  "",
].join("\n");

export const undatedTargetNote = [
  "---",
  "family: research",
  'title: "Compost Undated"',
  'summary: "Undated compost notes."',
  "tags: [example-wiki, garden]",
  "variant: general",
  "record_id: research_compost_undated",
  "---",
  "",
  "## Question",
  "",
  "What moisture level works?",
  "",
  "## Answer",
  "",
  "Like a wrung sponge.",
  "",
].join("\n");

export const replacedByUnresolvedRepair =
  "file the later note first (with a valid created date on or after this note's created date and a unique filed note name), set replaced_by to that note's file name, and run the command again.";

export function makeResearchWiki(
  notes: Readonly<Record<string, string>> = {
    [earlierNotePath]: earlierSeedNote,
    [laterNotePath]: laterSeedNote,
  },
): string {
  return familyWikiFixture({
    table: researchTable,
    notes,
  });
}

export function makeFixedResearchCli() {
  return makeNoteEditCli({
    stateHome: newStateHome(),
    calendar: {
      timeZone: "UTC",
      clock: () => new Date("2026-12-14T12:00:00.000Z"),
    },
  });
}
