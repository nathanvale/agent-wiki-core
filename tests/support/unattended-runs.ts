import { expect } from "bun:test";
import { draftAuditClock } from "./draft-audit.ts";
import {
  type EndedProcess,
  parseProcessEnvelope,
  resultOf,
  runFixtureProcess,
} from "./ingestion-wiki.ts";

const ownerRepair = "Run this with the owner present.";

export const unattendedVariable: Readonly<Record<string, string>> = {
  WIKI_UNATTENDED: "1",
};

export function ownerRequiredText(
  route: string,
  setBy: "option" | "variable",
): string {
  const marker =
    setBy === "option"
      ? "the --unattended option"
      : "the WIKI_UNATTENDED environment variable";
  return `${route} needs the owner, and ${marker} marks this run as unattended. Repair: ${ownerRepair}`;
}

export function runRelationshipRoute(
  stateHome: string,
  argv: readonly string[],
  extraEnv: Readonly<Record<string, string>> = {},
): EndedProcess {
  return runFixtureProcess(stateHome, [...argv, "--json"], {
    extraEnv: {
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      FIXTURE_WIKI_CLOCK: draftAuditClock,
      ...extraEnv,
    },
  });
}

export function expectOwnerRequired(run: EndedProcess, message: string): void {
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
  expect(resultOf(run)).toMatchObject({
    outcome: "refused",
    transactionState: "unchanged",
    causeCode: "DOMAIN_OWNER_REQUIRED",
    data: null,
    repairAction: ownerRepair,
    handoff: {
      owner: "human",
      inspect: [
        { kind: "command", command: "fixture-wiki.state.report", args: [] },
      ],
    },
  });
  expect(parseProcessEnvelope(run)["message"]).toBe(message);
}

export function dataOf(run: EndedProcess): unknown {
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
  return resultOf(run)["data"];
}
