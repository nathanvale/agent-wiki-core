import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { chatBatch, ingestionExamplesFolder } from "./support/ingestion.ts";
import {
  eraseArguments,
  firstErasureRequestId,
  pushBatchOk,
  resumeEraseArguments,
} from "./support/ingestion-erasure.ts";
import {
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  pushArguments,
  readSqlReceipts,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";

const ownWordsBatchPath = join(
  ingestionExamplesFolder,
  "valid/reflection-own-words.json",
);
const eraseRequest = {
  version: 1,
  requestId: firstErasureRequestId,
  record: "person_ada_example",
};
const repair = "Run this with the owner present.";

async function storedWiki(): Promise<{
  readonly stateHome: string;
  readonly wiki: string;
}> {
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  await pushBatchOk(stateHome, wiki, chatBatch());
  return { stateHome, wiki };
}

function resultOf(run: {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}): Readonly<Record<string, unknown>> {
  const result: unknown = parseProcessEnvelope(run)["result"];
  return typeof result === "object" && result !== null
    ? Object.fromEntries(Object.entries(result))
    : {};
}

describe("ingestion-batch push in unattended mode", () => {
  test(
    "--unattended refuses --erase with DOMAIN_OWNER_REQUIRED, a handoff and no change; the same erase attended runs",
    async () => {
      const { stateHome, wiki } = await storedWiki();
      const before = bytesOfFolders([stateHome, wiki]);
      const argv = [...eraseArguments(wiki, eraseRequest), "--json"];
      const run = runFixtureProcess(stateHome, [...argv, "--unattended"]);
      expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
      const result = resultOf(run);
      expect(result).toMatchObject({
        outcome: "refused",
        transactionState: "unchanged",
        causeCode: "DOMAIN_OWNER_REQUIRED",
        data: null,
        repairAction: repair,
        handoff: {
          owner: "human",
          inspect: [
            { kind: "command", command: "fixture-wiki.state.report", args: [] },
          ],
        },
      });
      expect(parseProcessEnvelope(run)["message"]).toBe(
        `ingestion-batch push --erase needs the owner, and the --unattended option marks this run as unattended. Repair: ${repair}`,
      );
      expect(bytesOfFolders([stateHome, wiki])).toEqual(before);
      const attended = runFixtureProcess(stateHome, argv);
      expect(attended.exitCode, `${attended.stderr}${attended.stdout}`).toBe(0);
      expect(bytesOfFolders([stateHome, wiki])).not.toEqual(before);
    },
    testTimeoutForCommands(3),
  );

  test(
    "WIKI_UNATTENDED alone refuses --resume-erase and names the variable",
    async () => {
      const { stateHome, wiki } = await storedWiki();
      const before = bytesOfFolders([stateHome, wiki]);
      const run = runFixtureProcess(
        stateHome,
        [...resumeEraseArguments(wiki, firstErasureRequestId), "--json"],
        { extraEnv: { WIKI_UNATTENDED: "1" } },
      );
      expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
      expect(resultOf(run)["causeCode"]).toBe("DOMAIN_OWNER_REQUIRED");
      expect(parseProcessEnvelope(run)["message"]).toBe(
        `ingestion-batch push --resume-erase needs the owner, and the WIKI_UNATTENDED environment variable marks this run as unattended. Repair: ${repair}`,
      );
      expect(bytesOfFolders([stateHome, wiki])).toEqual(before);
    },
    testTimeoutForCommands(2),
  );

  test(
    "WIKI_UNATTENDED=0 still marks the run unattended, so --erase is refused",
    async () => {
      const { stateHome, wiki } = await storedWiki();
      const run = runFixtureProcess(
        stateHome,
        [...eraseArguments(wiki, eraseRequest), "--json"],
        { extraEnv: { WIKI_UNATTENDED: "0" } },
      );
      expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
      expect(resultOf(run)["causeCode"]).toBe("DOMAIN_OWNER_REQUIRED");
    },
    testTimeoutForCommands(2),
  );

  test(
    "an own-words batch is refused unattended and stores nothing; a chat batch unattended and the own-words batch attended are both stored",
    async () => {
      const { stateHome, wiki } = await storedWiki();
      const storePath = storePathIn(stateHome);
      const receiptsBefore = readSqlReceipts(storePath);
      const before = bytesOfFolders([stateHome, wiki]);
      const argv = [...pushArguments(wiki, ownWordsBatchPath), "--json"];
      const refused = runFixtureProcess(stateHome, [...argv, "--unattended"]);
      expect(refused.exitCode, `${refused.stderr}${refused.stdout}`).toBe(3);
      expect(resultOf(refused)).toMatchObject({
        causeCode: "DOMAIN_OWNER_REQUIRED",
        data: null,
        repairAction: repair,
      });
      expect(parseProcessEnvelope(refused)["message"]).toBe(
        `The batch comes from "reflection", the declared own-words source, so it stores the owner's own words. ingestion-batch push --batch needs the owner, and the --unattended option marks this run as unattended. Repair: ${repair}`,
      );
      expect(bytesOfFolders([stateHome, wiki])).toEqual(before);
      expect(readSqlReceipts(storePath)).toEqual(receiptsBefore);
      const chat = runFixtureProcess(stateHome, [
        ...pushArguments(
          wiki,
          chatBatch(undefined, {
            window: {
              from: "2026-11-08T00:00:00+11:00",
              through: "2026-11-09T00:00:00+11:00",
            },
            items: [],
          }),
        ),
        "--json",
        "--unattended",
      ]);
      expect(chat.exitCode, `${chat.stderr}${chat.stdout}`).toBe(0);
      const attended = runFixtureProcess(stateHome, argv);
      expect(attended.exitCode, `${attended.stderr}${attended.stdout}`).toBe(0);
      expect(readSqlReceipts(storePath).length).toBe(receiptsBefore.length + 2);
    },
    testTimeoutForCommands(4),
  );

  test("the push reads the mode from its injected environment, not from process.env", async () => {
    const { stateHome, wiki } = await storedWiki();
    const previous = process.env["WIKI_UNATTENDED"];
    process.env["WIKI_UNATTENDED"] = "1";
    try {
      const attended = await runFixtureInProcess(
        stateHome,
        eraseArguments(wiki, eraseRequest),
      );
      expect(attended).toMatchObject({ kind: "envelope" });
      if (attended.kind !== "envelope") return;
      expect(attended.exitCode, attended.envelope.message).toBe(0);
    } finally {
      if (previous === undefined) delete process.env["WIKI_UNATTENDED"];
      else process.env["WIKI_UNATTENDED"] = previous;
    }
    const refused = await runFixtureInProcess(stateHome, [
      ...resumeEraseArguments(wiki, firstErasureRequestId),
      "--unattended",
    ]);
    expect(refused).toMatchObject({ kind: "envelope", exitCode: 3 });
    if (refused.kind !== "envelope") return;
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_OWNER_REQUIRED");
  });
});
