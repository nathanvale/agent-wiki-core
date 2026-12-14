import { storeReadRefusalAnswer } from "../shared/item-store/store-refusals.ts";
import {
  wikiInput,
  wikiReadCommand,
  wikiStoreReadCommand,
} from "../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import type {
  WikiReadAnswer,
  WikiStoreReadAnswer,
} from "../shared/wiki-command.ts";
import { runFamilyCheck } from "./check-read.ts";
import type {
  FamilyCheckCommandOptions,
  FamilyCheckRun,
} from "./check-read.ts";
import { sectionSealRuleLine } from "./section-finding-line.ts";

const skippedFileChecks = [
  "note-contract",
  "header-key-order",
  "heading-rule",
  "variant",
  "note-name",
  "wiki-rule",
] as const;

type FamilyCheckRunOutcome = {
  readonly answer: WikiStoreReadAnswer;
  readonly hasRelationshipSectionSeal: boolean;
};

function checkedAnswerOf(
  run: Extract<FamilyCheckRun, { readonly kind: "checked" }>,
): WikiStoreReadAnswer {
  const { findings, notes } = run;
  const findingNoun = findings.length === 1 ? "finding" : "findings";
  const noteNoun = notes.count === 1 ? "note" : "notes";
  switch (notes.kind) {
    case "files": {
      const notApplicableSuffix =
        notes.noteNameNotApplicable === 0
          ? ""
          : ` (note-name not applicable: ${String(notes.noteNameNotApplicable)})`;
      return {
        message: `Checked ${String(notes.count)} ${noteNoun} with ${String(findings.length)} ${findingNoun}${notApplicableSuffix}.`,
        data: {
          notes: notes.count,
          findings,
          noteNameNotApplicable: notes.noteNameNotApplicable,
        },
      };
    }
    case "remote":
      return {
        message: `Checked ${String(notes.count)} ${noteNoun} on surface "${notes.surfaceName}" with ${String(findings.length)} ${findingNoun}. Skipped file-only checks: ${skippedFileChecks.join(", ")}.`,
        data: {
          notes: notes.count,
          findings,
          noteNameNotApplicable: 0,
          skippedChecks: skippedFileChecks,
        },
      };
    default: {
      const unhandled: never = notes;
      return unhandled;
    }
  }
}

async function answerFamilyCheck(
  cli: string,
  wikiRoot: string,
  options: FamilyCheckCommandOptions,
): Promise<FamilyCheckRunOutcome> {
  const run = await runFamilyCheck({
    cli,
    wikiRoot,
    options,
    storeUse: "open",
  });
  switch (run.kind) {
    case "checked":
      return {
        answer: checkedAnswerOf(run),
        hasRelationshipSectionSeal: run.hasRelationshipSectionSeal,
      };
    case "refused":
      return {
        answer:
          run.storeRefusal === undefined
            ? { kind: "refused", message: run.message }
            : storeReadRefusalAnswer(run.storeRefusal),
        hasRelationshipSectionSeal: false,
      };
    default: {
      const unhandled: never = run;
      return unhandled;
    }
  }
}

function findingField(
  fields: ReadonlyMap<string, unknown>,
  key: string,
): string | null {
  const candidate = fields.get(key);
  return typeof candidate === "string" ? candidate : null;
}

function parsePlainFinding(raw: unknown): {
  readonly line: string;
  readonly isView: boolean;
  readonly isSeal: boolean;
} | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const fields = new Map(Object.entries(raw));
  const path = findingField(fields, "path");
  const check = findingField(fields, "check");
  const kind = findingField(fields, "kind");
  const detail = findingField(fields, "detail");
  if (path === null || check === null || kind === null || detail === null) {
    return null;
  }
  return {
    line: `  ${path} [${check}] ${kind}: ${detail}`,
    isView: check === "view",
    isSeal: check === "seal",
  };
}

function familyCheckPlainLines(
  envelope: {
    readonly result: { readonly data: unknown };
  },
  hasRelationshipSectionSeal: boolean,
): readonly string[] {
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return [];
  }
  const findings: unknown = Reflect.get(data, "findings");
  if (!Array.isArray(findings) || findings.length === 0) {
    return [];
  }
  const parsed = findings.flatMap((raw) => {
    const entry = parsePlainFinding(raw);
    return entry === null ? [] : [entry];
  });
  const lines = parsed.map((entry) => entry.line);
  const hasRelationshipFooterTrigger =
    parsed.some((entry) => entry.isView) ||
    (hasRelationshipSectionSeal && parsed.some((entry) => entry.isSeal));
  if (hasRelationshipFooterTrigger) {
    lines.push(sectionSealRuleLine);
  }
  return lines;
}

async function answerPlainFamilyCheck(
  cli: string,
  wikiRoot: string,
  options: FamilyCheckCommandOptions,
): Promise<{
  readonly answer: WikiReadAnswer;
  readonly hasRelationshipSectionSeal: boolean;
}> {
  const outcome = await answerFamilyCheck(cli, wikiRoot, options);
  const answer =
    outcome.answer.kind === "erasure-pending" ||
    outcome.answer.kind === "below-floor"
      ? { kind: "refused" as const, message: outcome.answer.message }
      : outcome.answer;
  return {
    answer,
    hasRelationshipSectionSeal: outcome.hasRelationshipSectionSeal,
  };
}

export function familyCheckFor<const Cli extends string>(
  cli: Cli,
  options: FamilyCheckCommandOptions = {},
) {
  let hasRelationshipSectionSeal = false;
  const identity: `${Cli}.family.check` = `${cli}.family.check`;
  const spec = {
    identity,
    route: ["family", "check"],
    summary:
      "Check every record in the wiki against the note contract and its family's heading rule.",
    group: "Families" as const satisfies WikiHelpGroup,
    ...(options.noteSurface === undefined
      ? {}
      : { noteSurface: options.noteSurface }),
    plain: (envelope: { readonly result: { readonly data: unknown } }) =>
      familyCheckPlainLines(envelope, hasRelationshipSectionSeal),
  };
  if (options.ingestion !== undefined) {
    return wikiStoreReadCommand(spec, wikiInput, async (wikiRoot) => {
      hasRelationshipSectionSeal = false;
      const outcome = await answerFamilyCheck(cli, wikiRoot, options);
      hasRelationshipSectionSeal = outcome.hasRelationshipSectionSeal;
      return outcome.answer;
    });
  }
  return wikiReadCommand(spec, wikiInput, async (wikiRoot) => {
    hasRelationshipSectionSeal = false;
    const outcome = await answerPlainFamilyCheck(cli, wikiRoot, options);
    hasRelationshipSectionSeal = outcome.hasRelationshipSectionSeal;
    return outcome.answer;
  });
}
