import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contractFor, runInProcess } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiCoreCauses,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import {
  type MemoryRecordSeed,
  type MemoryRefusedRecordSeed,
  memoryNoteSurface,
} from "agent-wiki-core/note-surface-kit";
import type { IngestionDeclarations } from "../../src/ingestion/rules.ts";
import type { SurfaceFault } from "../../src/note-surface/rules.ts";
import { weeklyLogHeader } from "../../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { ingestionWiki, newStateHome } from "./ingestion-wiki.ts";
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

function strictRecordSeed(recordId: string, title: string): MemoryRecordSeed {
  return {
    recordId,
    family: "person",
    location: { label: `Remote / ${title}`, href: null },
    title,
    headerFields: {
      record_id: recordId,
      family: "person",
      title,
    },
    sections: { Relationship: [] },
  };
}

export function checkInWeekBatch(
  source: string,
  records: readonly string[],
  items: readonly unknown[],
) {
  return {
    version: 1,
    source,
    window: {
      from: "2026-05-11T00:00:00Z",
      through: "2026-05-16T00:00:00Z",
    },
    records,
    items,
  };
}

const defaultStrictRecords: readonly MemoryRecordSeed[] = [
  strictRecordSeed("person_ada", "Ada"),
];

const defaultStrictExtraKinds: IngestionDeclarations["kinds"] = {
  "strict-reflection": {
    text: { maxCharacters: 2000 },
    holds: "strictest" as const,
  },
};

export function buildStrictCheckInContract(
  wikiRoot: string,
  environment: Readonly<Record<string, string | undefined>>,
  options: {
    readonly extraKinds?: IngestionDeclarations["kinds"];
    readonly records?: readonly MemoryRecordSeed[];
    readonly refusedRecords?: readonly MemoryRefusedRecordSeed[];
  } = {},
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
    records: options.records ?? defaultStrictRecords,
    ...(options.refusedRecords === undefined
      ? {}
      : { refusedRecords: options.refusedRecords }),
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
          ...(options.extraKinds ?? defaultStrictExtraKinds),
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

async function pushStrictBatch(
  runner: ReturnType<typeof runInProcess>,
  wikiRoot: string,
  name: string,
  payload: unknown,
): Promise<void> {
  const path = join(wikiRoot, name);
  writeFileSync(path, JSON.stringify(payload), "utf8");
  const outcome = await runner([
    "ingestion-batch",
    "push",
    "--wiki",
    wikiRoot,
    "--batch",
    path,
  ]);
  if (outcome.kind !== "envelope" || outcome.exitCode !== 0) {
    throw new Error(
      `pushStrictBatch failed for ${name}: ${outcome.kind === "envelope" ? outcome.envelope.message : outcome.kind}`,
    );
  }
}

export async function seedStrictReflectionFixture(input: {
  readonly reflectionId: string;
  readonly reflectionKind: string;
  readonly sentinel: string;
  readonly seedExtraKinds?: IngestionDeclarations["kinds"];
}): Promise<{
  readonly stateHome: string;
  readonly wiki: string;
  readonly env: Readonly<Record<string, string>>;
}> {
  const stateHome = newStateHome();
  const env = { XDG_STATE_HOME: stateHome };
  const wiki = ingestionWiki({});
  rmSync(join(wiki, "wiki"), { recursive: true, force: true });
  const seeded = buildStrictCheckInContract(wiki, env, {
    ...(input.seedExtraKinds === undefined
      ? {}
      : { extraKinds: input.seedExtraKinds }),
  });
  const runner = runInProcess(seeded.contract, seeded.setup([]));
  await pushStrictBatch(
    runner,
    wiki,
    "c.json",
    checkInWeekBatch(
      "chat",
      ["person_ada"],
      [checkInChatItem("c1", "person_ada", "2026-05-14T10:00:00Z")],
    ),
  );
  await pushStrictBatch(
    runner,
    wiki,
    "r.json",
    checkInWeekBatch(
      "reflection",
      ["person_ada"],
      [
        checkInReflectionItem(
          input.reflectionId,
          "person_ada",
          "2026-05-14T11:00:00Z",
          input.sentinel,
          { kind: input.reflectionKind },
        ),
      ],
    ),
  );
  return { stateHome, wiki, env };
}

export async function runRefusedListingCheckIn(input: {
  readonly recordId: string;
  readonly fault: SurfaceFault;
  readonly activity: "item" | "row";
}) {
  const stateHome = newStateHome();
  const env = { XDG_STATE_HOME: stateHome };
  const wiki = ingestionWiki({});
  rmSync(join(wiki, "wiki"), { recursive: true, force: true });
  if (input.activity === "item") {
    const seed = buildStrictCheckInContract(wiki, env, {
      records: [strictRecordSeed(input.recordId, "Refused")],
    });
    await pushStrictBatch(
      runInProcess(seed.contract, seed.setup([])),
      wiki,
      "refused-chat.json",
      checkInWeekBatch(
        "chat",
        [input.recordId],
        [checkInChatItem("rf-1", input.recordId, "2026-05-14T10:00:00Z")],
      ),
    );
  } else {
    writeCheckInLogFile(wiki, [
      `L1\t2026-05-14\t2026-W20\t${input.recordId}\tcare\tChecked in.\t-\tchat:rf-row\t-\t-\tnormal\t-`,
    ]);
  }
  const read = buildStrictCheckInContract(wiki, env, {
    records: [],
    refusedRecords: [{ recordId: input.recordId, fault: input.fault }],
  });
  return runInProcess(
    read.contract,
    read.setup([]),
  )(["weekly-log", "plan", "--wiki", wiki, "--check-in"]);
}
