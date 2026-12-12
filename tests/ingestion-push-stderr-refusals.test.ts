import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storeFolderIn,
} from "./support/ingestion-wiki.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

type RefusalCase = {
  readonly name: string;
  readonly expectedCause: string;
  readonly expectedRepair: RegExp;
  readonly forbidden?: readonly string[];
  readonly run: () => Promise<{
    readonly exitCode: number;
    readonly stderr: string;
  }>;
};

describe("P1-1: every refusal prints one line on stderr with cause and repair under 2,000 chars", () => {
  test(
    "table-driven real-process refusal causes and 100-finding batch stay one line with cause and repair",
    async () => {
      const cases: readonly RefusalCase[] = [
        {
          name: "DOMAIN_INGESTION_HELD",
          expectedCause: "DOMAIN_INGESTION_HELD",
          expectedRepair: /Repair:.*state report/i,
          forbidden: ["held-lock", "push the same batch again"],
          run: async () => {
            const stateHome = newStateHome();
            const wiki = ingestionWiki();
            const args = pushArguments(wiki, chatBatch([chatItem("held-1")]));
            let captured = { exitCode: -1, stderr: "" };
            await runFixtureInProcess(stateHome, args, {
              stateHandle: (state) => ({
                descriptor: state.descriptor,
                report: state.report,
                history: state.history,
                transaction: (context, declaration, work) =>
                  state.transaction(
                    context,
                    declaration,
                    async (tx, published) => {
                      captured = runFixtureProcess(stateHome, args);
                      await work(tx, published);
                    },
                  ),
              }),
            });
            return captured;
          },
        },
        {
          name: "DOMAIN_INGESTION_UNRESOLVED",
          expectedCause: "DOMAIN_INGESTION_UNRESOLVED",
          expectedRepair: /Repair:.*state report/i,
          forbidden: ["unresolved-case", "push the same batch again"],
          run: async () => {
            const stateHome = newStateHome();
            const wiki = ingestionWiki();
            const args = pushArguments(wiki, chatBatch([chatItem("unres-1")]));
            await runFixtureInProcess(stateHome, args, {
              stateHandle: (state) => ({
                descriptor: state.descriptor,
                report: state.report,
                history: state.history,
                transaction: (context, declaration, work) =>
                  state.transaction(
                    context,
                    {
                      ...declaration,
                      scope: { unknown: true },
                      supersedeUnresolved: false,
                    },
                    (tx, published) =>
                      work(
                        {
                          ...tx,
                          record: (effect, operation) =>
                            tx.record(effect, operation, () =>
                              Promise.resolve(false),
                            ),
                        },
                        published,
                      ),
                  ),
              }),
            });
            return runFixtureProcess(stateHome, args);
          },
        },
        {
          name: "DOMAIN_INGESTION_UNAVAILABLE",
          expectedCause: "DOMAIN_INGESTION_UNAVAILABLE",
          expectedRepair: /Repair:.*state folder/i,
          forbidden: [
            "Nothing was stored: unavailable.",
            "push the same batch again",
          ],
          run: () => {
            const stateHome = newStateHome();
            const wiki = ingestionWiki();
            mkdirSync(join(stateHome, "fixture-wiki"), { recursive: true });
            writeFileSync(
              join(stateHome, "fixture-wiki", "state"),
              "not-a-directory",
            );
            return Promise.resolve(
              runFixtureProcess(
                stateHome,
                pushArguments(wiki, chatBatch([chatItem("unavail-1")])),
              ),
            );
          },
        },
        {
          name: "read-only item-store folder (0555) ends on its own cause",
          expectedCause: "DOMAIN_PRECONDITION_UNMET",
          expectedRepair: /not writable.*Repair:/i,
          forbidden: ["push the same batch again"],
          run: () => {
            const stateHome = newStateHome();
            const wiki = ingestionWiki();
            const folder = storeFolderIn(stateHome);
            mkdirSync(folder, { recursive: true });
            chmodSync(folder, 0o555);
            try {
              return Promise.resolve(
                runFixtureProcess(
                  stateHome,
                  pushArguments(wiki, chatBatch([chatItem("readonly-1")])),
                ),
              );
            } finally {
              chmodSync(folder, 0o755);
            }
          },
        },
        {
          name: "DOMAIN_INGESTION_UNCONFIRMED",
          expectedCause: "DOMAIN_INGESTION_UNCONFIRMED",
          expectedRepair: /Repair:.*state report.*push the same batch again/i,
          run: () => {
            const stateHome = newStateHome();
            const wiki = ingestionWiki();
            return Promise.resolve(
              runFixtureProcess(
                stateHome,
                pushArguments(wiki, chatBatch([chatItem("unconf-1")])),
                { extraEnv: { FIXTURE_WIKI_UNCONFIRMED_READBACK: "1" } },
              ),
            );
          },
        },
        {
          name: "state report on corrupt or unreadable state folder",
          expectedCause: "DOMAIN_PRECONDITION_UNMET",
          expectedRepair: /Repair:.*state folder/i,
          run: () => {
            const stateHome = newStateHome();
            mkdirSync(join(stateHome, "fixture-wiki"), { recursive: true });
            writeFileSync(
              join(stateHome, "fixture-wiki", "state"),
              "not-a-directory",
            );
            return Promise.resolve(
              runFixtureProcess(stateHome, ["state", "report"]),
            );
          },
        },
        {
          name: "missing family-table.json reached through push",
          expectedCause: "DOMAIN_PRECONDITION_UNMET",
          expectedRepair:
            /^fixture-wiki: [^:]*family-table\.json:.*Repair:.*family-table\.json/i,
          forbidden: ["Note surface refused"],
          run: () => {
            const stateHome = newStateHome();
            const wiki = ingestionWiki();
            rmSync(join(wiki, "family-table.json"));
            return Promise.resolve(
              runFixtureProcess(
                stateHome,
                pushArguments(wiki, chatBatch([chatItem("ft-missing")])),
              ),
            );
          },
        },
        {
          name: "invalid family-table.json reached through push",
          expectedCause: "DOMAIN_PRECONDITION_UNMET",
          expectedRepair:
            /^fixture-wiki: [^:]*family-table\.json:.*Repair:.*family-table\.json/i,
          forbidden: ["Note surface refused"],
          run: () => {
            const stateHome = newStateHome();
            const wiki = ingestionWiki();
            writeFileSync(join(wiki, "family-table.json"), "{invalid-json");
            return Promise.resolve(
              runFixtureProcess(
                stateHome,
                pushArguments(wiki, chatBatch([chatItem("ft-invalid")])),
              ),
            );
          },
        },
        {
          name: "100-finding batch fits under 2,000 characters and ends with Repair",
          expectedCause: "DOMAIN_INGESTION_BATCH_REFUSED",
          expectedRepair:
            /and \d+ more \(use --json for all\)\. Repair:.*\[DOMAIN_INGESTION_BATCH_REFUSED\]$/i,
          run: () => {
            const stateHome = newStateHome();
            const wiki = ingestionWiki();
            const unknownRecords = Array.from(
              { length: 100 },
              (_, index) => `person_missing_${String(index)}`,
            );
            const items = unknownRecords.map((record, index) =>
              chatItem(`item-${String(index)}`, { record }),
            );
            return Promise.resolve(
              runFixtureProcess(
                stateHome,
                pushArguments(
                  wiki,
                  chatBatch(items, { records: unknownRecords }),
                ),
              ),
            );
          },
        },
      ];

      for (const entry of cases) {
        const result = await entry.run();
        expect(result.exitCode, `${entry.name}: ${result.stderr}`).toBe(3);
        const trimmed = result.stderr.trimEnd();
        expect(trimmed.includes("\n"), `${entry.name}: single line`).toBe(
          false,
        );
        expect(trimmed, `${entry.name}: cause code`).toContain(
          `[${entry.expectedCause}]`,
        );
        expect(trimmed, `${entry.name}: repair`).toMatch(entry.expectedRepair);
        expect(
          result.stderr.length,
          `${entry.name}: under 2,000 chars`,
        ).toBeLessThan(2000);
        for (const forbidden of entry.forbidden ?? []) {
          expect(trimmed, `${entry.name}: no "${forbidden}"`).not.toContain(
            forbidden,
          );
        }
      }
    },
    testTimeoutForCommands(12),
  );
});
