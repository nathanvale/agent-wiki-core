import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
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
  resultOf,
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
    "WIKI_UNATTENDED=0 still marks the run unattended, so --erase is refused; an empty variable does not",
    async () => {
      const { stateHome, wiki } = await storedWiki();
      const run = runFixtureProcess(
        stateHome,
        [...eraseArguments(wiki, eraseRequest), "--json"],
        { extraEnv: { WIKI_UNATTENDED: "0" } },
      );
      expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
      expect(resultOf(run)["causeCode"]).toBe("DOMAIN_OWNER_REQUIRED");
      const empty = runFixtureProcess(
        stateHome,
        [...eraseArguments(wiki, eraseRequest), "--json"],
        { extraEnv: { WIKI_UNATTENDED: "" } },
      );
      expect(empty.exitCode, `${empty.stderr}${empty.stdout}`).toBe(0);
    },
    testTimeoutForCommands(3),
  );

  test(
    "an own-words batch is refused with the option or the variable and creates no store; attended it is stored",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const before = bytesOfFolders([stateHome, wiki]);
      const argv = [...pushArguments(wiki, ownWordsBatchPath), "--json"];
      const byOption = runFixtureProcess(stateHome, [...argv, "--unattended"]);
      const byVariable = runFixtureProcess(stateHome, argv, {
        extraEnv: { WIKI_UNATTENDED: "1" },
      });
      for (const refused of [byOption, byVariable]) {
        expect(refused.exitCode, `${refused.stderr}${refused.stdout}`).toBe(3);
        expect(resultOf(refused)).toMatchObject({
          causeCode: "DOMAIN_OWNER_REQUIRED",
          data: null,
          repairAction: repair,
          handoff: { owner: "human" },
        });
      }
      expect(parseProcessEnvelope(byOption)["message"]).toBe(
        `The batch comes from "reflection", the declared own-words source, so it stores the owner's own words. ingestion-batch push --batch needs the owner, and the --unattended option marks this run as unattended. Repair: ${repair}`,
      );
      expect(existsSync(storePathIn(stateHome))).toBe(false);
      expect(bytesOfFolders([stateHome, wiki])).toEqual(before);
      const attended = runFixtureProcess(stateHome, argv);
      expect(attended.exitCode, `${attended.stderr}${attended.stdout}`).toBe(0);
      expect(readSqlReceipts(storePathIn(stateHome))).toHaveLength(1);
    },
    testTimeoutForCommands(3),
  );

  test(
    "a batch from another source is stored unattended with the same reply as attended",
    () => {
      const replies = [["--unattended"], []].map((extra) => {
        const stateHome = newStateHome();
        const run = runFixtureProcess(stateHome, [
          ...pushArguments(ingestionWiki(), chatBatch()),
          "--json",
          ...extra,
        ]);
        expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
        const stored = readSqlReceipts(storePathIn(stateHome)).map(
          (receipt) => [receipt.added, receipt.revised, receipt.unchanged],
        );
        return [
          parseProcessEnvelope(run)["message"],
          resultOf(run)["data"],
          stored,
        ];
      });
      expect(replies[0]?.[2]).toEqual([[1, 0, 0]]);
      expect(replies[0]).toEqual(replies[1]);
    },
    testTimeoutForCommands(4),
  );

  test("the push reads the mode from the environment it is mounted with, not from process.env", async () => {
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
    const mounted = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome, WIKI_UNATTENDED: "1" },
      ingestion: true,
    });
    const refused = await mounted.inProcess(
      resumeEraseArguments(wiki, firstErasureRequestId),
    );
    expect(refused).toMatchObject({ kind: "envelope" });
    if (refused.kind !== "envelope") return;
    expect(refused.exitCode, refused.envelope.message).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_OWNER_REQUIRED");
  });
});
