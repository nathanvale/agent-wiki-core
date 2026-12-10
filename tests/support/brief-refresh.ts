import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  draftAuditClock,
  overwriteNoteFile,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./chapter-apply.ts";
import { pushBatchInProcess } from "./chapter-plan.ts";
import { exampleDeclarationsOracle } from "./ingestion.ts";
import { readObject } from "./json.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

export const handEditedPlainLine =
  "- **Owner note:** Ada prefers the south gate.";

const handEditedLine = `> ${handEditedPlainLine}`;

export function markedBlockText(noteText: string, blockKey: string): string {
  const begin = `<!-- BEGIN:agent-wiki-core-block ${blockKey} -->`;
  const end = `<!-- END:agent-wiki-core-block ${blockKey} -->`;
  const start = noteText.indexOf(begin);
  const stop = noteText.indexOf(end);
  if (start < 0 || stop < start) {
    throw new Error(`Expected marked block "${blockKey}" in the note.`);
  }
  return noteText.slice(start, stop + end.length);
}

export function handEditBrief(notePath: string, line = handEditedLine): void {
  const before = readFileSync(notePath, "utf8");
  const after = before.replace(
    "> - **Next:** Nothing booked yet",
    `> - **Next:** Nothing booked yet\n${line}`,
  );
  if (after === before) throw new Error("Expected the brief Next line.");
  overwriteNoteFile(notePath, after);
}

export async function appliedBriefWiki() {
  const fixture = await setupCleanFirstChapterWiki({
    includeStandingFacts: true,
  });
  const first = await runChapterApplyInProcess(
    fixture.cli,
    fixture.wiki,
    fixture.draftPath,
  );
  expect(first.exitCode, first.envelope.message).toBe(0);
  return fixture;
}

export async function runBriefRefreshInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  args: readonly string[],
) {
  const outcome = await cli.inProcess([
    "brief",
    "refresh",
    "--wiki",
    wiki,
    ...args,
  ]);
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from brief refresh.");
  }
  return outcome;
}

export function briefRefreshRecords(data: unknown) {
  return readObject(data, "brief refresh data", (record) => record);
}

export function fieldAt(
  value: unknown,
  path: readonly (string | number)[],
): unknown {
  let current = value;
  for (const step of path) {
    if (typeof step === "number") {
      current = Array.isArray(current) ? current.at(step) : undefined;
    } else {
      current =
        typeof current === "object" &&
        current !== null &&
        Object.hasOwn(current, step)
          ? Reflect.get(current, step)
          : undefined;
    }
  }
  return current;
}

export const comingUpEditedPlainLine = "| 2026-06-01 | Seed swap at the hall |";

export function handEditComingUp(notePath: string): void {
  const before = readFileSync(notePath, "utf8");
  const after = before.replace(
    "> | Date | What |\n> | --- | --- |",
    `> | Date | What |\n> | --- | --- |\n> ${comingUpEditedPlainLine}`,
  );
  if (after === before) throw new Error("Expected the Coming up table.");
  overwriteNoteFile(notePath, after);
}

export function removeBriefNextLine(notePath: string): void {
  const before = readFileSync(notePath, "utf8");
  const after = before.replace(">\n> - **Next:** Nothing booked yet\n", "");
  if (after === before) throw new Error("Expected the brief Next line.");
  overwriteNoteFile(notePath, after);
}

export function calendarBriefCli(stateHome: string, clock = draftAuditClock) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: {
      ...exampleDeclarationsOracle.sources,
      calendar: { channels: ["meeting"], scheduled: true as const },
    },
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clock),
    },
  });
}

export function writeSecondPerson(wiki: string, recordId: string): string {
  const notePath = join(wiki, `wiki/people/${recordId}.md`);
  const text = chapterApplyPersonNote({ recordId })
    .replace("apple:ada-mercer", `apple:${recordId}`)
    .replace("# Ada Mercer", `# ${recordId}`);
  writeFileSync(notePath, text, "utf8");
  return notePath;
}

export async function pushCalendarItems(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  items: readonly {
    readonly id: string;
    readonly record: string;
    readonly occurred: string;
  }[],
): Promise<void> {
  const records = [...new Set(items.map((item) => item.record))];
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "calendar",
    window: { from: "2026-05-01T00:00:00Z", through: "2026-07-01T00:00:00Z" },
    records,
    items: items.map((item) => ({
      id: item.id,
      kind: "interaction",
      record: item.record,
      locator: `calendar:${item.id}`,
      occurred: item.occurred,
      channel: "meeting",
    })),
  });
}

export function appendToBrief(notePath: string, line: string): void {
  const before = readFileSync(notePath, "utf8");
  const marker = "<!-- END:agent-wiki-core-block The story so far -->";
  if (!before.includes(marker)) throw new Error("Expected a brief block.");
  overwriteNoteFile(notePath, before.replace(marker, `${line}\n${marker}`));
}
