import { join, relative, resolve } from "node:path";
import type {
  commonCauses,
  DiagnosticsCapability,
  JsonValue,
  ParsedPath,
  ProgramsCapability,
} from "agent-cli-kernel";
import {
  isFile,
  ownedMarkdownFiles,
  resolvePinnedRumdl,
} from "../shared/markdown-files.ts";
import {
  WikiReadRefusal,
  readRootedTextOptional,
} from "../shared/wiki-read.ts";
import { listWikiRootFilePaths } from "../shared/wiki-walk.ts";
import { canonicalRouteNames } from "../shared/rules.ts";
import {
  defaultSurfaceRootProfile,
  fileNotesRequiredRefusal,
  wikiRootRefusalFor,
} from "../shared/surface-profile.ts";
import type { SurfaceRootProfile } from "../shared/surface-profile.ts";
import type { NotesFindingGroupCause } from "./rules.ts";
import {
  countFindingsByLabel,
  formatGroupedRefusal,
  groupFindings,
  partitionExternalRelativeLinks,
  pinnedRumdlVersion,
} from "./rules.ts";
import type { RawRumdlFinding, SkippedExternalLink } from "./rules.ts";
import {
  defaultNotesTimeoutMilliseconds,
  runRumdlCheck,
  verifyRumdlVersion,
} from "./rumdl-runs.ts";
import { deadWikilinkFindings } from "./wikilink-check.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export const defaultNotesBudgetMilliseconds = 10_000;

type NoteCheckOutcome =
  | {
      readonly kind: "passed";
      readonly message: string;
      readonly data: {
        readonly rumdlVersion: string;
        readonly configPath: string;
        readonly filesChecked: number;
        readonly durationMilliseconds: number;
        readonly budgetMilliseconds: number;
        readonly findingCount: 0;
        readonly findings: readonly [];
        readonly externalLinksSkipped: readonly SkippedExternalLink[];
      };
    }
  | {
      readonly kind: "refused";
      readonly causeCode:
        | "DOMAIN_PRECONDITION_UNMET"
        | "DOMAIN_NOTES_LINTER_MISSING"
        | "DOMAIN_NOTES_LINTER_VERSION_MISMATCH"
        | "DOMAIN_NOTES_LINTER_FAILED"
        | "DOMAIN_NOTES_CHECK_BUDGET_EXCEEDED"
        | NotesFindingGroupCause;
      readonly message: string;
    };

type NoteCheckContext = {
  readonly repoRoot: string;
  readonly wikiRoot: string;
  readonly profile?: SurfaceRootProfile;
  readonly rumdlOverride: string | undefined;
  readonly configOverride?: string | undefined;
  readonly budgetMilliseconds: number;
  readonly timeoutMilliseconds?: number;
  readonly programs: ProgramsCapability;
  readonly diagnostics: DiagnosticsCapability;
  readonly parsePath: (value: string) => ParsedPath;
};

function buildCheckOutcome(options: {
  readonly request: NoteCheckContext;
  readonly rawFindings: readonly RawRumdlFinding[];
  readonly configPath: string;
  readonly filesChecked: number;
  readonly rumdlRuns: number;
  readonly rumdlVersion: string;
  readonly durationMilliseconds: number;
}): NoteCheckOutcome {
  const {
    request,
    rawFindings,
    configPath,
    filesChecked,
    rumdlRuns,
    rumdlVersion,
    durationMilliseconds,
  } = options;
  const { inWikiFindings, skippedExternalLinks } =
    partitionExternalRelativeLinks(rawFindings, request.wikiRoot);
  const groups = groupFindings(inWikiFindings, request.wikiRoot);
  const findingsByLabel = countFindingsByLabel(groups);
  const groupSummary: JsonValue = groups.map((group) => ({
    causeCode: group.causeCode,
    count: group.findings.length,
    rules: [...new Set(group.findings.map((item) => item.rule))],
  }));
  const relativeConfig =
    relative(request.repoRoot, configPath) || ".rumdl.toml";
  const budgetExceeded = durationMilliseconds > request.budgetMilliseconds;

  request.diagnostics.record(
    "notes.check.completed",
    {
      command: "rumdl check",
      rumdlVersion,
      configPath: relativeConfig,
      rumdlRuns,
      durationMilliseconds,
      budgetMilliseconds: request.budgetMilliseconds,
      budgetExceeded,
      filesChecked,
      findingCount: inWikiFindings.length,
      findingsByLabel,
      externalLinksSkippedCount: skippedExternalLinks.length,
      groups: groupSummary,
    },
    budgetExceeded ? "error" : "info",
  );

  const budgetMessage = refusalLine({
    problem: `Markdown check took ${String(durationMilliseconds)} ms for ${String(filesChecked)} file${filesChecked === 1 ? "" : "s"}, exceeding the ${String(request.budgetMilliseconds)} ms budget.`,
    repair: `Inspect the diagnostics log for slow files, move generated Markdown out of wiki/ and templates/ (${canonicalRouteNames.noteCheck} reads every Markdown file there, whatever .gitignore says), and run ${canonicalRouteNames.noteCheck} again.`,
  });
  const primary = groups[0];
  if (primary === undefined) {
    if (budgetExceeded) {
      return {
        kind: "refused",
        causeCode: "DOMAIN_NOTES_CHECK_BUDGET_EXCEEDED",
        message: budgetMessage,
      };
    }
    return {
      kind: "passed",
      message: `0 Markdown findings in ${String(filesChecked)} file${filesChecked === 1 ? "" : "s"} (rumdl ${rumdlVersion}, ${String(durationMilliseconds)} ms).`,
      data: {
        rumdlVersion,
        configPath: relativeConfig,
        filesChecked,
        durationMilliseconds,
        budgetMilliseconds: request.budgetMilliseconds,
        findingCount: 0,
        findings: [],
        externalLinksSkipped: skippedExternalLinks,
      },
    };
  }
  const findingsMessage = formatGroupedRefusal(
    groups,
    filesChecked,
    inWikiFindings.length,
  );
  return {
    kind: "refused",
    causeCode: primary.causeCode,
    message: budgetExceeded
      ? `${findingsMessage}\n[DOMAIN_NOTES_CHECK_BUDGET_EXCEEDED] ${budgetMessage}`
      : findingsMessage,
  };
}

function readCheckedFileTexts(
  wikiRoot: string,
  files: readonly string[],
): readonly {
  readonly filePath: string;
  readonly relativePath: string;
  readonly text: string;
}[] {
  const checkedFiles: {
    readonly filePath: string;
    readonly relativePath: string;
    readonly text: string;
  }[] = [];
  for (const filePath of files) {
    const relativePath = relative(wikiRoot, filePath).replaceAll("\\", "/");
    let text: string | null;
    try {
      text = readRootedTextOptional(wikiRoot, relativePath);
    } catch (error) {
      if (error instanceof WikiReadRefusal && error.reason === "not-utf8") {
        continue;
      }
      throw error;
    }
    if (text !== null) {
      checkedFiles.push({ filePath, relativePath, text });
    }
  }
  return checkedFiles;
}

export async function runNoteCheck(
  request: NoteCheckContext,
): Promise<NoteCheckOutcome> {
  const profile = request.profile ?? defaultSurfaceRootProfile;
  const rootProblem = wikiRootRefusalFor(request.wikiRoot, profile);
  if (rootProblem !== null) {
    return {
      kind: "refused",
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      message: rootProblem,
    };
  }
  const fileRefusal = fileNotesRequiredRefusal(profile);
  if (fileRefusal !== null) {
    return {
      kind: "refused",
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      message: fileRefusal,
    };
  }
  const configPath =
    request.configOverride === undefined
      ? join(request.repoRoot, ".rumdl.toml")
      : resolve(request.configOverride);
  if (!isFile(configPath)) {
    return {
      kind: "refused",
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      message: refusalLine({
        problem: `Missing rumdl settings file at ${configPath}.`,
        repair:
          "add .rumdl.toml at the repository root or pass a valid rumdl settings path, then run note check again.",
      }),
    };
  }
  const rumdlBinary = resolvePinnedRumdl(
    request.repoRoot,
    request.rumdlOverride,
  );
  if (rumdlBinary === null) {
    request.diagnostics.record(
      "notes.check.linter-missing",
      {
        expectedVersion: pinnedRumdlVersion,
        overrideSet: request.rumdlOverride !== undefined,
      },
      "error",
    );
    return {
      kind: "refused",
      causeCode: "DOMAIN_NOTES_LINTER_MISSING",
      message: refusalLine({
        problem: `Pinned rumdl ${pinnedRumdlVersion} is missing or not executable.`,
        repair: `Run bun install --frozen-lockfile in the repository root to install pinned rumdl ${pinnedRumdlVersion}.`,
      }),
    };
  }

  const executable = request.parsePath(rumdlBinary);
  const versionCheck = await verifyRumdlVersion({
    programs: request.programs,
    diagnostics: request.diagnostics,
    executable,
  });
  if (!versionCheck.ok) return versionCheck.outcome;

  const owned = ownedMarkdownFiles(request.wikiRoot, configPath);
  if (owned.kind === "unreadable-settings") {
    request.diagnostics.record(
      "notes.check.config-failed",
      {
        configPath,
        reason: owned.reason,
      },
      "error",
    );
    return {
      kind: "refused",
      causeCode: "DOMAIN_NOTES_LINTER_FAILED",
      message: refusalLine({
        problem: `${owned.reason}.`,
        repair: `Ensure .rumdl.toml is a readable UTF-8 file under 1 MiB with valid permissions and TOML syntax, then run ${canonicalRouteNames.noteCheck} again.`,
      }),
    };
  }
  if (owned.kind === "linked") {
    return {
      kind: "refused",
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      message: refusalLine({
        problem: `${owned.linkedPath} is a symlink inside the wiki root, and ${canonicalRouteNames.noteCheck} does not follow a link under wiki/ or templates/, so what it points at would go unchecked.`,
        repair: `Replace ${owned.linkedPath} with the real file or folder it points at, or remove it, then run ${canonicalRouteNames.noteCheck} again.`,
      }),
    };
  }
  if (owned.kind === "special-file") {
    return {
      kind: "refused",
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      message: refusalLine({
        problem: `${owned.path} is a ${owned.entryKind} inside the wiki root, and ${canonicalRouteNames.noteCheck} only reads regular Markdown files under wiki/ and templates/.`,
        repair: `Remove ${owned.path} or replace it with a regular Markdown file, then run ${canonicalRouteNames.noteCheck} again.`,
      }),
    };
  }
  const executed = await runRumdlCheck({
    programs: request.programs,
    diagnostics: request.diagnostics,
    executable,
    wikiRoot: request.wikiRoot,
    configPath,
    files: owned.files,
    rumdlVersion: versionCheck.version,
    timeoutMilliseconds:
      request.timeoutMilliseconds ?? defaultNotesTimeoutMilliseconds,
  });
  if (!executed.ok) return executed.outcome;

  const wikilinkFindings = deadWikilinkFindings({
    wikiFilePaths:
      owned.files.length === 0 ? [] : listWikiRootFilePaths(request.wikiRoot),
    checkedFiles: readCheckedFileTexts(request.wikiRoot, owned.files),
  });

  return buildCheckOutcome({
    request,
    rawFindings: [...executed.findings, ...wikilinkFindings],
    configPath,
    filesChecked: owned.files.length,
    rumdlRuns: executed.rumdlRuns,
    rumdlVersion: versionCheck.version,
    durationMilliseconds: executed.durationMilliseconds,
  });
}
