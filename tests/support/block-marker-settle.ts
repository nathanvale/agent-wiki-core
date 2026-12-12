import { generatedRecordId } from "./block-marker-notes.ts";
import { markerNotePath } from "./block-marker-checks.ts";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NoteSurface, SurfaceMount } from "agent-wiki-core/notes";
import type { ObsidianSurfaceSeam } from "../../src/note-surface/obsidian.ts";
import { readItemStore } from "../../src/shared/item-store/read.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import type { ItemStoreContents } from "../../src/shared/item-store/read.ts";
import { endMarker, startMarker } from "./block-marker-notes.ts";
import {
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  runCrashFixtureProcess,
  runFixtureProcess,
  storeSelectionIn,
} from "./ingestion-wiki.ts";
import { readObject } from "./json.ts";
import { noteWithSection } from "./obsidian-note-surface.ts";
import { faultingFileSeam } from "./obsidian-write-faults.ts";
import { readFamilyCheckFindings } from "./seal-check.ts";
import { commandTimeoutMilliseconds, root } from "./wiki.ts";
import type { FamilyCheckFinding } from "./seal-check.ts";

const settleRecordId = generatedRecordId;
export const settleNotePath = markerNotePath;
const settleSection = "Fixture blocks";
export const approvedKey = "2026-11 November";
export const commandKey = "Standing facts";

export type SettleWiki = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly notePath: string;
  readonly noteFolder: string;
};

type PutReply = {
  readonly exitCode: number;
  readonly causeCode: string | null;
  readonly outcome: string | null;
  readonly message: string;
  readonly stderr: string;
};

export function settleWiki(): SettleWiki {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({
    notes: {
      [settleNotePath]: noteWithSection(settleRecordId, settleSection, ""),
    },
  });
  return {
    wiki,
    stateHome,
    notePath: join(wiki, settleNotePath),
    noteFolder: join(wiki, "wiki/people"),
  };
}

function plainFor(key: string): string {
  return key === approvedKey
    ? `### ${key}\nWe walked the harbour every Sunday.`
    : `### ${key}\n- Likes coffee`;
}

function putArgumentsFor(
  wiki: SettleWiki,
  key: string,
  headerFields?: string,
): readonly string[] {
  return [
    "fixture-block",
    "put",
    "--wiki",
    wiki.wiki,
    "--record",
    settleRecordId,
    "--key",
    key,
    "--plain",
    plainFor(key),
    "--appearance",
    key === approvedKey ? "approved" : "command",
    "--written-on",
    "2026-12-01",
    ...(headerFields === undefined ? [] : ["--header-fields", headerFields]),
    "--json",
  ];
}

function outcomeOf(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  const value: unknown = Object.hasOwn(data, "outcome")
    ? Reflect.get(data, "outcome")
    : undefined;
  return typeof value === "string" ? value : null;
}

function putReplyFrom(
  stdout: string,
  exitCode: number,
  stderr: string,
): PutReply {
  const envelope = parseProcessEnvelope({ exitCode, stdout, stderr: "" });
  const result = readObject(envelope["result"], "result", (value) => value);
  const data = result["data"];
  const outcome = outcomeOf(data);
  const causeCode = result["causeCode"];
  const message = envelope["message"];
  return {
    exitCode,
    causeCode: typeof causeCode === "string" ? causeCode : null,
    outcome,
    message: typeof message === "string" ? message : "",
    stderr,
  };
}

export function putAsProcess(
  wiki: SettleWiki,
  key: string,
  headerFields?: string,
): PutReply {
  const run = runFixtureProcess(
    wiki.stateHome,
    putArgumentsFor(wiki, key, headerFields),
  );
  return putReplyFrom(run.stdout, run.exitCode, run.stderr);
}

export function killedPut(
  wiki: SettleWiki,
  key: string,
  killAt: string,
  headerFields?: string,
): boolean {
  return runCrashFixtureProcess(
    wiki.stateHome,
    putArgumentsFor(wiki, key, headerFields),
    killAt,
  ).killed;
}

export function familyCheckAsProcess(
  wiki: SettleWiki,
): readonly FamilyCheckFinding[] {
  const run = runFixtureProcess(wiki.stateHome, [
    "family",
    "check",
    "--wiki",
    wiki.wiki,
    "--json",
  ]);
  const result = readObject(
    parseProcessEnvelope(run)["result"],
    "result",
    (value) => value,
  );
  return readFamilyCheckFindings(result["data"]);
}

export function temporaryFilesIn(wiki: SettleWiki): readonly string[] {
  return readdirSync(wiki.noteFolder).filter((name) => name.endsWith(".tmp"));
}

function storeOf(wiki: SettleWiki): ItemStoreContents {
  const read = readItemStore(storeSelectionIn(wiki.stateHome));
  if (read.kind !== "ok") throw new Error(`item store read ${read.kind}`);
  return read.value;
}

export function savedNamesIn(wiki: SettleWiki): readonly (string | null)[] {
  return storeOf(wiki).pendingPublications.map((row) => row.stepState);
}

function deleteBlockByHand(wiki: SettleWiki, key: string): void {
  const lines = readFileSync(wiki.notePath, "utf8").split("\n");
  const start = lines.indexOf(startMarker(key));
  const end = lines.indexOf(endMarker(key), start);
  if (start === -1 || end === -1) {
    throw new Error(`The note holds no marked block "${key}" to delete.`);
  }
  writeFileSync(
    wiki.notePath,
    [...lines.slice(0, start), ...lines.slice(end + 1)].join("\n"),
  );
}

function approvedEntryText(wiki: SettleWiki): string | null {
  const entry = storeOf(wiki)
    .blockEntries.filter((item) => item.blockKey === approvedKey)
    .toSorted((left, right) => right.version - left.version)[0];
  return entry?.state === "in-note" ? entry.plainText : null;
}

export function savedFileExists(wiki: SettleWiki, savedName: string): boolean {
  return existsSync(join(wiki.wiki, savedName));
}

type HeldRun = {
  readonly released: () => Promise<PutReply>;
};

export async function putPausedBeforeRename(
  wiki: SettleWiki,
  key: string,
): Promise<HeldRun> {
  const child = Bun.spawn(
    [
      process.execPath,
      "run",
      join(root, "tests/fixtures/crash-consumer-cli.ts"),
      ...putArgumentsFor(wiki, key),
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        XDG_STATE_HOME: wiki.stateHome,
        HOME: wiki.stateHome,
        FIXTURE_CRASH_AT: "never",
        FIXTURE_PAUSE_AT: "before-rename",
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      timeout: commandTimeoutMilliseconds,
      killSignal: "SIGKILL",
    },
  );
  const reader = child.stderr.getReader();
  let seen = "";
  while (!seen.includes("paused before rename")) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error(`Paused run ended early: ${seen}`);
    seen += new TextDecoder().decode(chunk.value);
  }
  const restOfStderr = async (): Promise<string> => {
    let rest = seen;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return rest;
      rest += new TextDecoder().decode(chunk.value);
    }
  };
  return {
    released: async () => {
      void child.stdin.write("go\n");
      void child.stdin.end();
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        restOfStderr(),
      ]);
      return putReplyFrom(stdout, exitCode, stderr);
    },
  };
}

export type SettleDriver = {
  readonly killedAfterRename: (
    wiki: SettleWiki,
    key: string,
    headerFields?: string,
  ) => Promise<void>;
  readonly familyCheck: (
    wiki: SettleWiki,
  ) => Promise<readonly FamilyCheckFinding[]>;
  readonly put: (
    wiki: SettleWiki,
    key: string,
    headerFields?: string,
  ) => Promise<PutReply>;
};

export const processDriver: SettleDriver = {
  killedAfterRename: (wiki, key, headerFields) => {
    if (!killedPut(wiki, key, "after-rename", headerFields)) {
      return Promise.reject(new Error("The put was not killed."));
    }
    return Promise.resolve();
  },
  familyCheck: (wiki) => Promise.resolve(familyCheckAsProcess(wiki)),
  put: (wiki, key, headerFields) =>
    Promise.resolve(putAsProcess(wiki, key, headerFields)),
};

export function inProcessDriver(
  surfaceFor: (mount: SurfaceMount, seam: ObsidianSurfaceSeam) => NoteSurface,
): SettleDriver {
  const run = async (
    wiki: SettleWiki,
    argv: readonly string[],
    failAfterRename: boolean,
  ) => {
    const outcome = await fixtureWiki({
      environment: { XDG_STATE_HOME: wiki.stateHome },
      ingestion: true,
      noteSurface: (mount) =>
        surfaceFor(mount, {
          fileSeam: faultingFileSeam(
            (faultPoint) => failAfterRename && faultPoint === "after-rename",
          ),
        }),
    }).inProcess(argv);
    if (outcome.kind !== "envelope") throw new Error("No envelope.");
    return outcome;
  };
  const putReply = async (
    wiki: SettleWiki,
    argv: readonly string[],
  ): Promise<PutReply> => {
    const written: string[] = [];
    const stderrWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk: string | Uint8Array) => {
      written.push(
        typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
      );
      return true;
    };
    try {
      const outcome = await run(wiki, argv, false);
      const data = outcome.envelope.result.data;
      return {
        exitCode: outcome.exitCode,
        causeCode: outcome.envelope.result.causeCode,
        outcome: outcomeOf(data),
        message: outcome.envelope.message,
        stderr: written.join(""),
      };
    } finally {
      process.stderr.write = stderrWrite;
    }
  };
  return {
    killedAfterRename: async (wiki, key, headerFields) => {
      await run(wiki, putArgumentsFor(wiki, key, headerFields), true);
    },
    familyCheck: async (wiki) =>
      readFamilyCheckFindings(
        (await run(wiki, ["family", "check", "--wiki", wiki.wiki], false))
          .envelope.result.data,
      ),
    put: (wiki, key, headerFields) =>
      putReply(wiki, putArgumentsFor(wiki, key, headerFields)),
  };
}

export async function deletionAfterRenameFailures(
  driver: SettleDriver,
): Promise<readonly string[]> {
  const wiki = settleWiki();
  await driver.killedAfterRename(wiki, approvedKey);
  deleteBlockByHand(wiki, approvedKey);
  const failures: string[] = [];
  const findings = (await driver.familyCheck(wiki)).map(
    (finding) => `${finding.kind}:${finding.detail}`,
  );
  if (
    findings.length !== 1 ||
    findings[0]?.startsWith(`seal-missing:${approvedKey} is missing`) !== true
  ) {
    failures.push(
      `after the rename and a deletion the family check reported ${JSON.stringify(findings)}, not one seal-missing for "${approvedKey}"`,
    );
  }
  const other = await driver.put(wiki, commandKey);
  if (other.outcome !== "written") {
    failures.push(`a later put ended ${String(other.outcome)}`);
  }
  if (approvedEntryText(wiki)?.includes("We walked the harbour") !== true) {
    failures.push(`"${approvedKey}" lost its approved text: no entry holds it`);
  }
  const refused = await driver.put(wiki, approvedKey);
  if (
    !refused.message.includes("invalid-edit") ||
    !refused.message.includes(`"${approvedKey}"`)
  ) {
    failures.push(`a put of "${approvedKey}" was not refused naming it`);
  }
  if (temporaryFilesIn(wiki).length > 0) {
    failures.push(`temporary files left: ${temporaryFilesIn(wiki).join(", ")}`);
  }
  return failures;
}
