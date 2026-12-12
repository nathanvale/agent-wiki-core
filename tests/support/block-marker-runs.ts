import { readFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurfaceFactory } from "agent-wiki-core/notes";
import { readItemStore } from "../../src/shared/item-store/read.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { endMarker, startMarker } from "./block-marker-notes.ts";
import {
  ingestionWiki,
  newStateHome,
  runFixtureProcess,
  storeSelectionIn,
} from "./ingestion-wiki.ts";
import { parseJson, readObject, readString } from "./json.ts";
import { runNoteCheck } from "./note-check.ts";
import { noteWithSection } from "./obsidian-note-surface.ts";
import {
  independentSha256Seal,
  readFamilyCheckFindings,
} from "./seal-check.ts";

export const melbourneZone = "Australia/Melbourne";

type FixtureRun = {
  readonly exitCode: number;
  readonly message: string;
  readonly data: unknown;
};

type FixtureRunner = (
  stateHome: string,
  argv: readonly string[],
) => Promise<FixtureRun>;

export const realProcessRunner: FixtureRunner = (stateHome, argv) => {
  const run = runFixtureProcess(stateHome, [...argv, "--json"], {
    extraEnv: { FIXTURE_WIKI_TIME_ZONE: melbourneZone, TZ: "UTC" },
  });
  const envelope = readObject(
    parseJson(run.stdout, "fixture envelope"),
    "fixture envelope",
    (record) => record,
  );
  const result = readObject(
    envelope["result"],
    "fixture envelope.result",
    (record) => record,
  );
  return Promise.resolve({
    exitCode: run.exitCode,
    message: `${readString(envelope["message"], "fixture envelope.message")}\n${run.stderr}`,
    data: result["data"],
  });
};

export function inProcessRunner(
  noteSurface: NoteSurfaceFactory,
): FixtureRunner {
  return async (stateHome, argv) => {
    const outcome = await fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface,
    }).inProcess(argv);
    if (outcome.kind !== "envelope") {
      return {
        exitCode: -1,
        message: `no envelope: ${outcome.kind}`,
        data: null,
      };
    }
    return {
      exitCode: outcome.exitCode,
      message: outcome.envelope.message,
      data: outcome.envelope.result.data,
    };
  };
}

const commandKey = "Standing facts";
const commandPlain = "### Standing facts\n- Likes coffee";
export const commandInstant = "2026-11-30T15:15:00Z";

function expectedCommandInterior(titleDate: string): readonly string[] {
  return [
    `> [!info] Standing facts · written ${titleDate}`,
    ">",
    "> - Likes coffee",
  ];
}

type CheckOneRun = {
  readonly wiki: string;
  readonly noteText: string;
  readonly failures: readonly string[];
};

function markedInterior(
  lines: readonly string[],
  key: string,
): readonly string[] | null {
  const start = lines.indexOf(startMarker(key));
  const end = lines.indexOf(endMarker(key), start + 1);
  return start === -1 || end === -1 ? null : lines.slice(start + 1, end);
}

async function readBackFailures(wiki: string): Promise<readonly string[]> {
  const surface = obsidianNoteSurface({ wikiRoot: wiki, families: ["person"] });
  const read = await surface.read("person_ada_example", "Fixture blocks");
  if (read.kind !== "read") return [`read refused: ${read.fault.kind}`];
  const block = read.note.blocks.find((item) => item.key === commandKey);
  return block?.plain === commandPlain
    ? []
    : [`plain form read back ${JSON.stringify(block?.plain ?? null)}`];
}

function entrySealFailures(
  stateHome: string,
  interior: readonly string[],
): readonly string[] {
  const stored = readItemStore(storeSelectionIn(stateHome));
  if (stored.kind !== "ok") return [`item store read ${stored.kind}`];
  const entry = stored.value.blockEntries.find(
    (item) => item.blockKey === commandKey,
  );
  const failures: string[] = [];
  if (entry?.seal !== independentSha256Seal(interior.join("\n"))) {
    failures.push("entry seal is not the SHA-256 of the sealed text");
  }
  if (entry === undefined || !entry.writtenAt.endsWith("Z")) {
    failures.push("entry instant is not stored in UTC");
  }
  return failures;
}

export async function blockMarkersCheckOneRun(
  runner: FixtureRunner,
  titleDate: string,
): Promise<CheckOneRun> {
  const stateHome = newStateHome();
  const notePath = "wiki/people/ada-example.md";
  const wiki = ingestionWiki({
    notes: {
      [notePath]: noteWithSection("person_ada_example", "Fixture blocks", ""),
    },
  });
  const failures: string[] = [];
  const put = await runner(stateHome, [
    "fixture-block",
    "put",
    "--wiki",
    wiki,
    "--record",
    "person_ada_example",
    "--key",
    commandKey,
    "--plain",
    commandPlain,
    "--appearance",
    "command",
    "--written-on",
    commandInstant,
    "--fields",
    "counted=1",
  ]);
  if (put.exitCode !== 0) failures.push(`put exited ${String(put.exitCode)}`);
  const noteText = readFileSync(join(wiki, notePath), "utf8");
  const interior = markedInterior(noteText.split("\n"), commandKey);
  if (interior === null) {
    failures.push("the block is not between a start marker and an end marker");
    return { wiki, noteText, failures };
  }
  if (
    JSON.stringify(interior) !==
    JSON.stringify(expectedCommandInterior(titleDate))
  ) {
    failures.push(`callout between markers was ${JSON.stringify(interior)}`);
  }
  failures.push(...(await readBackFailures(wiki)));
  failures.push(...entrySealFailures(stateHome, interior));
  const family = await runner(stateHome, ["family", "check", "--wiki", wiki]);
  const familyFindings = readFamilyCheckFindings(family.data);
  if (family.exitCode !== 0 || familyFindings.length > 0) {
    failures.push(`family check reported ${JSON.stringify(familyFindings)}`);
  }
  const noteRun = runNoteCheck(["--wiki", wiki]);
  if (noteRun.exitCode !== 0) {
    failures.push(
      `note check reported ${JSON.stringify(noteRun.envelope.result.data)}`,
    );
  }
  return { wiki, noteText, failures };
}
