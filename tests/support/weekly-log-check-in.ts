import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contractFor } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiCoreCauses,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { weeklyLogHeader } from "../../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { exampleDeclarationsOracle } from "./ingestion.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";
import { root } from "./wiki.ts";

const checkInClock = "2026-05-15T12:00:00Z";

export function checkInPersonNote(
  recordId: string,
  title: string,
  extraHeader = "",
): string {
  return `${[
    "---",
    "family: person",
    `title: ${title}`,
    `summary: ${title} note.`,
    "created: 2026-01-01",
    `record_id: ${recordId}`,
    "tags: [wiki/record]",
    ...(extraHeader === "" ? [] : [extraHeader]),
    "---",
    "",
    "## Relationship",
    "",
  ].join("\n")}\n`;
}

export function writeCheckInLogFile(
  wiki: string,
  rows: readonly string[],
): string {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, "2026.tsv");
  writeFileSync(filePath, `${[weeklyLogHeader, ...rows].join("\n")}\n`, "utf8");
  return filePath;
}

export function mountedCheckInCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(checkInClock),
    },
  });
}

export function checkInPlainEnv(): Readonly<Record<string, string>> {
  return {
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: checkInClock,
  };
}

export function checkInChatItem(id: string, record: string, occurred: string) {
  return {
    id,
    kind: "interaction",
    record,
    locator: `chat:${id}`,
    occurred,
    channel: "direct",
  };
}

export function checkInReflectionItem(
  id: string,
  record: string,
  occurred: string,
  text: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    kind: "own-words",
    record,
    locator: `reflection:${id}`,
    occurred,
    text,
    ...extra,
  };
}

export function buildStrictCheckInContract(
  wikiRoot: string,
  environment: Readonly<Record<string, string | undefined>>,
) {
  const strictState = stateAddon({
    root: wikiStateFolders("strict-cli", environment).state,
    report: stateReportIdentity("strict-cli"),
  });
  const surface = memoryNoteSurface({
    wikiRoot,
    profile: {
      surface: "strict-memory",
      notes: "remote",
      publication: "recoverable-steps",
      folding: "available",
      highestLevel: "strictest",
      history: "store-only",
    },
    records: [
      {
        recordId: "person_ada",
        family: "person",
        location: { label: "Remote / Ada", href: null },
        title: "Ada",
        headerFields: {
          record_id: "person_ada",
          family: "person",
          title: "Ada",
        },
        sections: { Relationship: [] },
      },
    ],
  });
  const contract = contractFor({
    cli: "strict-cli",
    commands: wikiCoreFor("strict-cli", {
      repoRoot: root,
      environment,
      noteSurface: () => surface,
      ingestion: {
        sources: exampleDeclarationsOracle.sources,
        families: exampleDeclarationsOracle.families,
        ownWordsSource: "reflection",
        kinds: {
          ...exampleDeclarationsOracle.kinds,
          "strict-reflection": {
            text: { maxCharacters: 2000 },
            holds: "strictest" as const,
          },
        },
        state: strictState,
      },
      relationship: {
        ...defaultCombinedRelationshipSettings,
        highestLevel: "strictest" as const,
        clock: () => new Date(checkInClock),
      },
    }),
    causes: wikiCoreCauses,
    state: strictState.descriptor,
    installedAddons: ["programs", "diagnostics", "state"],
  });
  return {
    contract,
    setup: (argv: readonly string[]) => ({
      emergencyRecord: strictState.emergencyRecord,
      addons: {
        programs: programsAddon(),
        diagnostics: diagnosticsAddon({
          cli: "strict-cli",
          environment,
          argv,
        }),
      },
    }),
  };
}
