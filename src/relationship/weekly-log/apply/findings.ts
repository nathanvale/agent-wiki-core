import { formatBoundedFindingsRefusal } from "../../../shared/text/rules.ts";
import {
  type WeeklyLogReadOutcome,
  isWeeklyLogTempEntryName,
  readWikiGitHistory,
  weeklyLogReadFailureText,
} from "../../../shared/weekly-log.ts";
import {
  type WeeklyLogRelativePath,
  parseWeeklyLogRelativePath,
} from "../rules.ts";
import { formatWeeklyLogSealFindingText } from "../seal/rules.ts";
import { refusalLine, repairLine } from "../../../shared/refusal-line.ts";

const maxRefusalMessageCharacters = 1800;

export type WeeklyLogApplyFinding = {
  readonly check: "weekly-log" | "seal" | "draft-audit";
  readonly kind: string;
  readonly path?: WeeklyLogRelativePath;
  readonly line: number;
  readonly detail: string;
};

export function findingsRefusalText(
  prefix: string,
  findings: readonly {
    readonly check: string;
    readonly kind: string;
    readonly path?: string;
    readonly line: number;
    readonly detail: string;
  }[],
  suffix: string,
): string {
  const parts = findings.map((finding) =>
    finding.path === undefined
      ? `line ${String(finding.line)} (${finding.check}/${finding.kind}): ${finding.detail}`
      : `${finding.path}:${String(finding.line)} (${finding.check}/${finding.kind}): ${finding.detail}`,
  );
  return formatBoundedFindingsRefusal({
    prefix,
    parts,
    maxCharacters: maxRefusalMessageCharacters,
    fullSuffix: suffix,
    truncatedSuffix: suffix,
    emptyOmittedRepair: repairLine("run with --json to inspect every finding."),
  });
}

export function formatInvalidLogFindings(
  wikiRoot: string,
  outcome: Extract<
    WeeklyLogReadOutcome,
    { readonly kind: "unreadable" | "invalid" }
  >,
):
  | {
      readonly kind: "surface-unavailable";
      readonly message: string;
      readonly retryAfterMs: number | null;
    }
  | { readonly kind: "log-unreadable"; readonly message: string }
  | {
      readonly kind: "log-invalid";
      readonly message: string;
      readonly findings: readonly WeeklyLogApplyFinding[];
    } {
  if (outcome.kind === "unreadable") {
    const fileName = outcome.failure.path.slice(
      outcome.failure.path.lastIndexOf("/") + 1,
    );
    if (
      outcome.failure.kind === "entry-symlink" &&
      isWeeklyLogTempEntryName(fileName)
    ) {
      return {
        kind: "surface-unavailable",
        message: weeklyLogReadFailureText(outcome.failure),
        retryAfterMs: null,
      };
    }
    return {
      kind: "log-unreadable",
      message: weeklyLogReadFailureText(outcome.failure),
    };
  }
  const history = readWikiGitHistory(wikiRoot);
  const sealEntries: WeeklyLogApplyFinding[] = outcome.sealFindings.map(
    (finding) => ({
      check: "seal",
      kind: finding.kind,
      path: finding.path,
      line: finding.line,
      detail: formatWeeklyLogSealFindingText(finding, history.kind),
    }),
  );
  const parseEntries: WeeklyLogApplyFinding[] = outcome.findings.map(
    (finding) => {
      const parsedPath = parseWeeklyLogRelativePath(finding.path);
      return {
        check: "weekly-log",
        kind: finding.kind,
        ...(parsedPath === null ? {} : { path: parsedPath }),
        line: finding.line,
        detail: finding.detail,
      };
    },
  );
  const findings = [...sealEntries, ...parseEntries];
  const message = findingsRefusalText(
    `Weekly log apply refused because the existing weekly log has ${String(findings.length)} finding${findings.length === 1 ? "" : "s"}: `,
    findings,
    refusalLine({
      problem: ".",
      repair:
        "fix every weekly-log or seal finding and run family check --wiki <root> before retrying weekly-log apply.",
    }),
  );
  return { kind: "log-invalid", message, findings };
}
