import { repairLine } from "../../shared/refusal-line.ts";
import { parseStoreEpoch } from "../batch/retractions/rules.ts";
import { batchContract } from "../batch/rules.ts";
import type { StoreEpoch } from "../batch/rules.ts";
import { parsePartyKey } from "../party-key/rules.ts";
import type { PartyKey } from "../party-key/rules.ts";
import { fieldsOf, numberField, textField } from "../summary/rules.ts";

type PushPlanFinding = {
  readonly position: string;
  readonly kind: string;
  readonly id?: string;
};

type PushPlanCoverageGap = {
  readonly from: string;
  readonly through: string;
};

type PushPlanRecordCoverage = {
  readonly record: string;
  readonly coveredTo: string | null;
  readonly coverageGaps: readonly PushPlanCoverageGap[];
};

type PushPlanPartyCoverage = {
  readonly party: PartyKey;
  readonly coveredTo: string | null;
  readonly coverageGaps: readonly PushPlanCoverageGap[];
};

type PushPlanContract = {
  readonly version: number;
  readonly addition: number;
};

type PushPlanFindingsRefusal = {
  readonly wouldRefuse: true;
  readonly findings: readonly PushPlanFinding[];
  readonly accepts: PushPlanContract;
};

type PushPlanEpochStaleRefusal = {
  readonly wouldRefuse: true;
  readonly reason: "epoch-stale";
  readonly storeEpoch: StoreEpoch;
  readonly accepts: PushPlanContract;
};

type PushPlanWouldRefuse = PushPlanFindingsRefusal | PushPlanEpochStaleRefusal;

type PushPlan = {
  readonly wouldRefuse: false;
  readonly storeEpoch: StoreEpoch;
  readonly wouldAdd: number;
  readonly wouldRevise: number;
  readonly unchanged: number;
  readonly wouldRetract: number;
  readonly retractionsUnchanged: number;
  readonly wouldBeLate: number;
  readonly records: readonly PushPlanRecordCoverage[];
  readonly parties: readonly PushPlanPartyCoverage[];
  readonly nowFiled?: readonly string[];
  readonly unlinkedPartyKeys: number;
  readonly accepts: PushPlanContract;
};

export type PushPlanData = PushPlanWouldRefuse | PushPlan;

export function refusedPushPlan(
  findings: readonly PushPlanFinding[],
): PushPlanFindingsRefusal {
  return {
    wouldRefuse: true,
    findings: findings.map((finding) => ({ ...finding })),
    accepts: batchContract,
  };
}

export function epochStalePushPlan(
  storeEpoch: StoreEpoch,
): PushPlanEpochStaleRefusal {
  return {
    wouldRefuse: true,
    reason: "epoch-stale",
    storeEpoch,
    accepts: batchContract,
  };
}

export function pushPlanLine(plan: PushPlanData): string {
  switch (plan.wouldRefuse) {
    case true:
      if ("reason" in plan) {
        return `Would refuse the batch: store epoch is ${String(plan.storeEpoch)} (the store was changed by an erasure).`;
      }
      return `Would refuse the batch with ${String(plan.findings.length)} finding${plan.findings.length === 1 ? "" : "s"}.`;
    case false:
      return `Would add ${String(plan.wouldAdd)}, revise ${String(plan.wouldRevise)}, leave ${String(plan.unchanged)} unchanged, retract ${String(plan.wouldRetract)} (${String(plan.retractionsUnchanged)} unchanged), and flag ${String(plan.wouldBeLate)} late.`;
    default: {
      const unhandled: never = plan;
      return unhandled;
    }
  }
}

function parseContract(value: unknown): PushPlanContract | null {
  const fields = fieldsOf(value);
  if (fields === null) return null;
  const version = numberField(fields, "version");
  const addition = numberField(fields, "addition");
  if (version === null || addition === null) return null;
  return { version, addition };
}

function parseFindings(value: unknown): readonly PushPlanFinding[] | null {
  if (!Array.isArray(value)) return null;
  const findings: PushPlanFinding[] = [];
  for (const entry of value) {
    const fields = fieldsOf(entry);
    if (fields === null) return null;
    const position = textField(fields, "position");
    const kind = textField(fields, "kind");
    if (position === null || kind === null) return null;
    const id = textField(fields, "id");
    findings.push(id === null ? { position, kind } : { position, kind, id });
  }
  return findings;
}

function parseCoverageGaps(value: unknown): readonly PushPlanCoverageGap[] {
  if (!Array.isArray(value)) return [];
  const gaps: PushPlanCoverageGap[] = [];
  for (const entry of value) {
    const fields = fieldsOf(entry);
    if (fields === null) continue;
    const from = textField(fields, "from");
    const through = textField(fields, "through");
    if (from !== null && through !== null) gaps.push({ from, through });
  }
  return gaps;
}

function parseRecordCoverage(
  value: unknown,
): readonly PushPlanRecordCoverage[] {
  if (!Array.isArray(value)) return [];
  const entries: PushPlanRecordCoverage[] = [];
  for (const raw of value) {
    const fields = fieldsOf(raw);
    if (fields === null) continue;
    const record = textField(fields, "record");
    if (record === null) continue;
    entries.push({
      record,
      coveredTo: textField(fields, "coveredTo"),
      coverageGaps: parseCoverageGaps(fields.get("coverageGaps")),
    });
  }
  return entries;
}

function parsePartyCoverage(value: unknown): readonly PushPlanPartyCoverage[] {
  if (!Array.isArray(value)) return [];
  const entries: PushPlanPartyCoverage[] = [];
  for (const raw of value) {
    const fields = fieldsOf(raw);
    if (fields === null) continue;
    const rawParty = textField(fields, "party");
    if (rawParty === null) continue;
    const party = parsePartyKey(rawParty);
    if (party === null) continue;
    entries.push({
      party,
      coveredTo: textField(fields, "coveredTo"),
      coverageGaps: parseCoverageGaps(fields.get("coverageGaps")),
    });
  }
  return entries;
}

function parseStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const strings: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string") strings.push(entry);
  }
  return strings.length === 0 ? undefined : strings;
}

function parsePushPlanData(value: unknown): PushPlanData | null {
  const fields = fieldsOf(value);
  if (fields === null) return null;
  const wouldRefuse = fields.get("wouldRefuse");
  const accepts = parseContract(fields.get("accepts"));
  if (accepts === null) return null;
  if (wouldRefuse === true) {
    if (textField(fields, "reason") === "epoch-stale") {
      const storeEpoch = parseStoreEpoch(fields.get("storeEpoch"));
      return storeEpoch === null
        ? null
        : { wouldRefuse: true, reason: "epoch-stale", storeEpoch, accepts };
    }
    const findings = parseFindings(fields.get("findings"));
    return findings === null ? null : { wouldRefuse: true, findings, accepts };
  }
  if (wouldRefuse !== false) return null;
  const storeEpoch = parseStoreEpoch(fields.get("storeEpoch"));
  const wouldAdd = numberField(fields, "wouldAdd");
  const wouldRevise = numberField(fields, "wouldRevise");
  const unchanged = numberField(fields, "unchanged");
  const wouldRetract = numberField(fields, "wouldRetract");
  const retractionsUnchanged = numberField(fields, "retractionsUnchanged");
  const wouldBeLate = numberField(fields, "wouldBeLate");
  const unlinkedPartyKeys = numberField(fields, "unlinkedPartyKeys");
  if (
    storeEpoch === null ||
    wouldAdd === null ||
    wouldRevise === null ||
    unchanged === null ||
    wouldRetract === null ||
    retractionsUnchanged === null ||
    wouldBeLate === null ||
    unlinkedPartyKeys === null
  ) {
    return null;
  }
  const nowFiled = parseStringArray(fields.get("nowFiled"));
  return {
    wouldRefuse: false,
    storeEpoch,
    wouldAdd,
    wouldRevise,
    unchanged,
    wouldRetract,
    retractionsUnchanged,
    wouldBeLate,
    records: parseRecordCoverage(fields.get("records")),
    parties: parsePartyCoverage(fields.get("parties")),
    ...(nowFiled === undefined ? {} : { nowFiled }),
    unlinkedPartyKeys,
    accepts,
  };
}

function formatGaps(gaps: readonly PushPlanCoverageGap[]): string {
  if (gaps.length === 0) return "no coverage gaps";
  return `coverage gaps: ${gaps.map((gap) => `${gap.from} to ${gap.through}`).join(", ")}`;
}

function formatSubjectLine(
  label: string,
  coveredTo: string | null,
  gaps: readonly PushPlanCoverageGap[],
): string {
  return `  ${label}: covered to ${coveredTo ?? "none"} (${formatGaps(gaps)})`;
}

export function pushPlanPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const plan = parsePushPlanData(envelope.result.data);
  if (plan === null) return [];
  const contractLine = `Accepted contract: version ${String(plan.accepts.version)}, addition ${String(plan.accepts.addition)}`;
  switch (plan.wouldRefuse) {
    case true: {
      if ("reason" in plan) {
        return [
          contractLine,
          `Reason: ${plan.reason}`,
          `Store epoch: ${String(plan.storeEpoch)}`,
          repairLine(
            `the store was changed by an erasure; the connector must re-export from the source at store epoch ${String(plan.storeEpoch)} before pushing again.`,
          ),
        ];
      }
      const findingLines = plan.findings.map((finding) =>
        finding.id === undefined
          ? `  ${finding.position} (${finding.kind})`
          : `  ${finding.position} (${finding.kind}, id ${finding.id})`,
      );
      return [
        contractLine,
        ...findingLines,
        repairLine(
          "fix every finding by position and kind, then push the whole batch again.",
        ),
      ];
    }
    case false: {
      const lines: string[] = [
        contractLine,
        `Store epoch: ${String(plan.storeEpoch)}`,
        `Unlinked party keys: ${String(plan.unlinkedPartyKeys)}`,
      ];
      if (plan.nowFiled !== undefined && plan.nowFiled.length > 0) {
        lines.push(`Now filed: ${plan.nowFiled.join(", ")}.`);
      }
      for (const entry of plan.records) {
        lines.push(
          formatSubjectLine(entry.record, entry.coveredTo, entry.coverageGaps),
        );
      }
      for (const entry of plan.parties) {
        lines.push(
          formatSubjectLine(entry.party, entry.coveredTo, entry.coverageGaps),
        );
      }
      return lines;
    }
    default: {
      const unhandled: never = plan;
      return unhandled;
    }
  }
}
