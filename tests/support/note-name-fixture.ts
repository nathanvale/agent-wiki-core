import { expect } from "bun:test";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runCoreCli,
} from "./family-wiki.ts";
import type { ObservedFinding } from "./family-wiki.ts";

export const noteNameTable = {
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/archive/"],
  reservedFamilies: { "wiki/areas/": "area" },
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      headings: [{ name: "Purpose", optional: false }],
    },
    {
      family: "research",
      folder: "wiki/research/",
      headings: [{ name: "Findings", optional: false }],
    },
    {
      family: "meeting",
      folder: "wiki/meetings/",
      noteNames: "dated-title",
      headings: [{ name: "Notes", optional: false }],
    },
  ],
};

export type NoteOptions = {
  readonly family?: string | null;
  readonly title?: string | null;
  readonly heading?: string | null;
  readonly summary?: string | null;
  readonly created?: string | null;
  readonly replacedBy?: string | null;
  readonly tags?: readonly string[];
  readonly sectionName?: string;
  readonly sectionBody?: string | null;
};

const defaultNoteOptions: Required<NoteOptions> = {
  family: "project",
  title: null,
  heading: "Sample Project",
  summary: "Summary text.",
  created: "2026-11-28",
  replacedBy: null,
  tags: [],
  sectionName: "Purpose",
  sectionBody: "Ship the first version.",
};

export function makeNote(overrides: NoteOptions = {}): string {
  const options = { ...defaultNoteOptions, ...overrides };
  const headerEntries: readonly (readonly [string, string | null])[] = [
    ["family", options.family],
    ["title", options.title === null ? null : `"${options.title}"`],
    ["summary", options.summary === null ? null : `"${options.summary}"`],
    ["created", options.created],
    [
      "replaced_by",
      options.replacedBy === null ? null : `"${options.replacedBy}"`,
    ],
    ["tags", `[${options.tags.join(", ")}]`],
  ];
  const lines = [
    "---",
    ...headerEntries.flatMap(([key, value]) =>
      value === null ? [] : [`${key}: ${value}`],
    ),
    "---",
  ];
  if (options.heading !== null) lines.push("", `# ${options.heading}`);
  if (options.sectionBody !== null) {
    lines.push("", `## ${options.sectionName}`, "", options.sectionBody);
  }
  return `${lines.join("\n")}\n`;
}

export function checkSummary(
  table: Record<string, unknown>,
  notes: Readonly<Record<string, string>>,
): readonly string[] {
  const wiki = familyWikiFixture({ table, notes });
  const run = readFamilyCheckRun(
    runCoreCli(["family", "check", "--wiki", wiki], 10_000),
  );
  expect(run.exitCode).toBe(0);
  expect(run.causeCode).toBe("SUCCESS_UNCHANGED");
  return run.findings.map(
    (finding: ObservedFinding) =>
      `${finding.path}|${finding.check}|${finding.kind}`,
  );
}
