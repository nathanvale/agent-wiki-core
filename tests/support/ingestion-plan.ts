import { expect } from "bun:test";
import { partyKey } from "agent-wiki-core/ingestion";
import {
  parseProcessEnvelope,
  runFixtureInProcess,
  runFixtureProcess,
  storedIn,
} from "./ingestion-wiki.ts";
import { readObject } from "./json.ts";

export function mustPartyKey(
  kind: "phone" | "email",
  handle: string,
  secret: Uint8Array,
): string {
  const outcome =
    kind === "phone"
      ? partyKey({
          kind: "phone",
          handle,
          defaultCallingCode: "+61",
          secret,
        })
      : partyKey({ kind: "email", handle, secret });
  if (!outcome.ok) throw new Error("Expected valid fictional party key.");
  return outcome.key;
}

export function envelopeData(
  run: Awaited<ReturnType<typeof runFixtureInProcess>>,
): Record<string, unknown> {
  expect(run.kind).toBe("envelope");
  if (run.kind !== "envelope") {
    throw new Error("Expected envelope from fixture CLI.");
  }
  expect(run.exitCode, run.envelope.message).toBe(0);
  return readObject(
    run.envelope.result.data,
    "envelope.result.data",
    (record) => record,
  );
}

export function processEnvelopeData(
  run: ReturnType<typeof runFixtureProcess>,
): Record<string, unknown> {
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
  expect(run.stderr).toBe("");
  const parsed = parseProcessEnvelope(run);
  const result = readObject(parsed["result"], "result", (record) => record);
  return readObject(result["data"], "result.data", (record) => record);
}

export function lateCountForBatch(
  stateHome: string,
  source: string,
  itemIds: readonly string[],
  scheduledSources?: ReadonlySet<string>,
): number {
  const ids = new Set(itemIds);
  return storedIn(stateHome, undefined, scheduledSources).items.filter(
    (item) => item.source === source && ids.has(item.id) && item.late,
  ).length;
}

export function assertPlanMatchesPush(
  planData: Record<string, unknown>,
  pushData: Record<string, unknown>,
  expectedLateCount: number,
): void {
  expect(planData["wouldRefuse"]).toBe(false);
  expect(planData["wouldAdd"]).toBe(pushData["added"]);
  expect(planData["wouldRevise"]).toBe(pushData["revised"]);
  expect(planData["unchanged"]).toBe(pushData["unchanged"]);
  expect(planData["wouldBeLate"]).toBe(expectedLateCount);
  expect(planData["records"]).toEqual(pushData["records"]);
  expect(planData["parties"]).toEqual(pushData["parties"]);
  expect(planData["nowFiled"]).toEqual(pushData["nowFiled"]);
  expect(planData["accepts"]).toEqual(pushData["accepts"]);
}
