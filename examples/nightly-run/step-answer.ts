import { z } from "zod";
import type { ChildEnd } from "./process-group.ts";

type RecordCount = { readonly record: string; readonly count: number };

type ChildFinding = { readonly kind: string; readonly detail: string };

export type ChildAnswer = {
  readonly outcome: string;
  readonly causeCode: string;
  readonly message: string;
  readonly findings: readonly ChildFinding[];
  readonly envelope: unknown;
};

export type StepOutcome =
  | { readonly kind: "completed"; readonly causeCode: string | null }
  | { readonly kind: "needs-owner"; readonly causeCode: string }
  | {
      readonly kind: "refused";
      readonly causeCode: string | null;
      readonly repair: string;
    }
  | { readonly kind: "stopped" }
  | { readonly kind: "timed-out" }
  | { readonly kind: "no-answer" };

export const ownerRequiredCause = "DOMAIN_OWNER_REQUIRED";

const ownerFindingKinds: ReadonlySet<string> = new Set([
  "owner-kind-unattended",
  "next-time-unattended",
  "pushed-evidence-missing",
]);

const findingSchema = z.object({
  kind: z.string(),
  detail: z.string().optional(),
});

const answerSchema = z.object({
  message: z.string(),
  result: z.object({
    outcome: z.string(),
    causeCode: z.string(),
    data: z
      .object({
        findings: z.array(findingSchema).optional(),
        draft: z.object({ findings: z.array(findingSchema) }).optional(),
      })
      .nullable(),
  }),
});

const uncitedAnswerSchema = z.object({
  result: z.object({
    data: z.object({
      uncited: z
        .array(
          z.object({
            record: z.string(),
            count: z.number().int().nonnegative(),
          }),
        )
        .nullable(),
    }),
  }),
});

function childAnswerOf(stdout: string): ChildAnswer | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { message, result } = parsed.data;
  const refusedFindings =
    result.outcome === "refused" ? result.data?.findings : undefined;
  const findings = result.data?.draft?.findings ?? refusedFindings ?? [];
  return {
    outcome: result.outcome,
    causeCode: result.causeCode,
    message,
    envelope: raw,
    findings: findings.map((finding) => ({
      kind: finding.kind,
      detail: finding.detail ?? finding.kind,
    })),
  };
}

function outcomeOfAnswer(answer: ChildAnswer): StepOutcome {
  const { causeCode, findings } = answer;
  if (answer.outcome === "refused" && causeCode === ownerRequiredCause) {
    return { kind: "needs-owner", causeCode };
  }
  if (
    findings.length > 0 &&
    findings.every((finding) => ownerFindingKinds.has(finding.kind))
  ) {
    return { kind: "needs-owner", causeCode };
  }
  if (answer.outcome === "success" && findings.length === 0) {
    return { kind: "completed", causeCode };
  }
  const repair =
    answer.outcome === "success"
      ? findings.map((finding) => finding.detail).join(" ")
      : answer.message;
  return { kind: "refused", causeCode, repair };
}

export function outcomeOfEnd(end: ChildEnd): {
  readonly outcome: StepOutcome;
  readonly answer: ChildAnswer | null;
} {
  switch (end.kind) {
    case "timed-out":
      return { outcome: { kind: "timed-out" }, answer: null };
    case "stopped":
      return { outcome: { kind: "stopped" }, answer: null };
    case "ended": {
      if (
        end.signalCode !== null ||
        end.exitCode === 130 ||
        end.exitCode === 143
      ) {
        return { outcome: { kind: "stopped" }, answer: null };
      }
      const answer =
        end.stdout.truncated || end.stderrTruncated
          ? null
          : childAnswerOf(end.stdout.text);
      return answer === null
        ? { outcome: { kind: "no-answer" }, answer: null }
        : { outcome: outcomeOfAnswer(answer), answer };
    }
    default: {
      const unhandled: never = end;
      return unhandled;
    }
  }
}

export function uncitedReadOf(end: ChildEnd): {
  readonly outcome: StepOutcome;
  readonly records: readonly RecordCount[];
} {
  const { outcome, answer } = outcomeOfEnd(end);
  if (answer?.outcome !== "success") return { outcome, records: [] };
  const parsed = uncitedAnswerSchema.safeParse(answer.envelope);
  return parsed.success
    ? { outcome, records: parsed.data.result.data.uncited ?? [] }
    : { outcome: { kind: "no-answer" }, records: [] };
}
