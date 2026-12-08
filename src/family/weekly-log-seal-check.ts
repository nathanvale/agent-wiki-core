import {
  type WeeklyLogSealFinding,
  formatWeeklyLogSealFindingText,
} from "../relationship/weekly-log/seal/rules.ts";
import type { WeeklyLogHistoryKind } from "../shared/weekly-log.ts";
import type { Finding } from "./rules.ts";

export function weeklyLogSealFindings(
  findings: readonly WeeklyLogSealFinding[],
  history: WeeklyLogHistoryKind,
): readonly Finding[] {
  return findings.map((finding) => ({
    path: finding.path,
    check: "seal",
    kind: finding.kind,
    detail: formatWeeklyLogSealFindingText(finding, history.kind),
  }));
}
