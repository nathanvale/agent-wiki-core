import { lstatSync } from "node:fs";
import { join } from "node:path";
import type {
  SealFailureSpan,
  WeeklyLogSealFinding,
} from "../relationship/weekly-log/seal/rules.ts";
import type { Finding } from "./rules.ts";

type WeeklyLogHistoryKind =
  | { readonly kind: "git" }
  | { readonly kind: "none" };

export function readWikiGitHistory(wikiRoot: string): WeeklyLogHistoryKind {
  try {
    const stats = lstatSync(join(wikiRoot, ".git"));
    if (stats.isSymbolicLink()) return { kind: "none" };
    if (stats.isDirectory() || stats.isFile()) return { kind: "git" };
    return { kind: "none" };
  } catch (error) {
    void error;
    return { kind: "none" };
  }
}

function spanDetailText(path: string, span: SealFailureSpan): string {
  switch (span.kind) {
    case "single-row":
      return `${path}:${String(span.line)}: Row seal does not match this row and the chain before it.`;
    case "since-row":
      return `${path}:${String(span.toLine)}: Row seal does not match; a row between ${span.fromPath}:${String(span.fromLine)} and ${path}:${String(span.toLine)} was changed, added, or removed.`;
    case "from-start":
      return `${path}:${String(span.toLine)}: Row seal does not match; a row from the start of the weekly log through ${path}:${String(span.toLine)} was changed, added, or removed.`;
    default: {
      const unhandled: never = span;
      return unhandled;
    }
  }
}

function repairTextFor(path: string, history: WeeklyLogHistoryKind): string {
  if (history.kind === "git") {
    return `Repair: inspect changes from the wiki root with \`git diff -- ${path}\` and restore the changed row from version history (warning: \`git restore\` drops rows appended since the last commit); to fix a wrong row, append a \`correction\` row through weekly-log apply.`;
  }
  return "Repair: restore the changed row from the wiki's version history; to fix a wrong row, append a `correction` row through weekly-log apply.";
}

export function weeklyLogSealFindings(
  findings: readonly WeeklyLogSealFinding[],
  history: WeeklyLogHistoryKind,
): readonly Finding[] {
  return findings.map((finding) => {
    const headline =
      finding.kind === "seal-broken"
        ? spanDetailText(finding.path, finding.span)
        : `${finding.path}:${String(finding.line)}: Row seal cell is malformed; expected "-" or "v1:sha256:<64 lower-case hex>".`;
    return {
      path: finding.path,
      check: "seal",
      kind: finding.kind,
      detail: `${headline} ${repairTextFor(finding.path, history)}`,
    };
  });
}
