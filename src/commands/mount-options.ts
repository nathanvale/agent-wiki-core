import type { IngestionOption } from "../ingestion/option.ts";
import {
  assertIngestionDeclarations,
  type IngestionDeclarations,
} from "../ingestion/rules.ts";
import type {
  NoteSurfaceFactory,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import { wikiHighestLevelOf } from "../relationship/privacy/rules.ts";
import type { RelationshipSettings } from "../relationship/settings/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";
import {
  parseSuiteFolder,
  stateReportIdentity,
  type SuiteFolder,
} from "../shared/state-folders.ts";

export function assertOptionalSuite(
  rawSuite: string | undefined,
): SuiteFolder | undefined {
  if (rawSuite === undefined) return undefined;
  const parsed = parseSuiteFolder(rawSuite);
  if (!parsed.ok) {
    throw new Error(parsed.message);
  }
  return parsed.value;
}

export function declaredIngestionFor(
  ingestion: IngestionOption | undefined,
): IngestionDeclarations | undefined {
  if (ingestion === undefined) return undefined;
  assertIngestionDeclarations(ingestion);
  return ingestion;
}

export function probeSurfaceProfile(
  noteSurface: NoteSurfaceFactory,
): SurfaceProfile | null {
  try {
    return noteSurface({ wikiRoot: "", families: [] }).profile;
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  }
}

export function mountError(problem: string, repair: string): Error {
  return new Error(refusalLine({ problem, repair }));
}

export function assertStateHandle(
  cli: string,
  state: IngestionOption["state"],
): void {
  const step = state.descriptor.ifNoResult.step;
  if (
    step.kind !== "command" ||
    step.command !== stateReportIdentity(cli) ||
    step.args.length !== 0
  ) {
    throw mountError(
      "The state add-on must report through the core's state report command with no arguments.",
      "build the state add-on with report: stateReportIdentity(cli).",
    );
  }
}

export function assertStrictestIngestionKinds(
  ingestion: IngestionDeclarations,
  relationship: RelationshipSettings | undefined,
): void {
  const hasStrictestKind = Object.values(ingestion.kinds).some(
    (kind) => kind.holds === "strictest",
  );
  if (!hasStrictestKind) return;
  if (relationship === undefined) {
    throw mountError(
      'Invalid ingestion declarations: an item kind with holds "strictest" requires a wiki that may hold strictest notes, but relationship settings are not enabled.',
      'remove holds "strictest" from this wiki\'s ingestion declarations, or enable relationship with highestLevel "strictest" on a note surface whose SurfaceProfile.highestLevel is "strictest".',
    );
  }
  const highestLevel = wikiHighestLevelOf(relationship);
  if (highestLevel !== "strictest") {
    throw mountError(
      `Invalid ingestion declarations: an item kind with holds "strictest" requires a wiki that may hold strictest notes, but wiki highest level is "${highestLevel}".`,
      'remove holds "strictest" from this wiki\'s ingestion declarations, or raise relationship.highestLevel to "strictest" on a note surface whose SurfaceProfile.highestLevel is "strictest".',
    );
  }
}
