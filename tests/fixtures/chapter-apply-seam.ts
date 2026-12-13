import type {
  IngestionOption,
  WikiCoreOptions,
} from "agent-wiki-core/commands";
import { chapterApplyOptionsFor } from "../../src/commands/chapter-commands.ts";
import { obsidianNoteSurface } from "../../src/note-surface/obsidian.ts";
import { chapterApplyFor } from "../../src/relationship/chapter-apply.ts";
import type { ChapterReopenStoreSeam } from "../../src/relationship/chapter-apply/prepare.ts";
import { assertCalendars } from "../../src/shared/calendar/rules.ts";

export function chapterApplyWithReopenSeam<const Cli extends string>(input: {
  readonly cli: Cli;
  readonly coreOptions: WikiCoreOptions & {
    readonly ingestion: IngestionOption;
  };
  readonly chapterReopenStoreSeam: ChapterReopenStoreSeam | undefined;
}): ReturnType<typeof chapterApplyFor<Cli>> | null {
  const { cli, coreOptions, chapterReopenStoreSeam } = input;
  if (
    chapterReopenStoreSeam === undefined ||
    coreOptions.relationship === undefined
  ) {
    return null;
  }
  const relationship = coreOptions.relationship;
  const calendars = assertCalendars({
    calendarTimeZone: coreOptions.calendar?.timeZone,
    relationshipTimeZone: relationship.timeZone,
    calendarClock: coreOptions.calendar?.clock,
    familyClock: coreOptions.family?.clock,
    ingestionClock: coreOptions.ingestion.clock,
    relationshipClock: relationship.clock,
    zone: "required",
  });
  if (calendars.zone !== "declared") {
    throw new Error("Expected declared calendar zone for chapter apply seam.");
  }
  const existingSections = coreOptions.commandOwnedSections ?? [];
  const commandOwnedSections = existingSections.includes(
    relationship.sectionHeading,
  )
    ? existingSections
    : [...existingSections, relationship.sectionHeading];
  const applyOptions = chapterApplyOptionsFor({
    options: {
      environment: coreOptions.environment,
      noteSurface: coreOptions.noteSurface ?? obsidianNoteSurface,
      calendars,
      commandOwnedSections,
      chapterReopenStoreSeam,
    },
    ingestion: coreOptions.ingestion,
    relationship,
    calendar: calendars.relationship,
  });
  return chapterApplyFor(cli, applyOptions);
}
