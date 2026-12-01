import { join } from "node:path";
import { archetypeExtrasTableFrom } from "../note-contract/archetypes/rules.ts";
import type { ArchetypeExtrasTable } from "../note-contract/archetypes/rules.ts";
import { noteNameNotApplicableCount } from "../note-name/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { readRecords } from "../shared/markdown-files.ts";
import { errorReason } from "../shared/rumdl-config.ts";
import { wikiInput, wikiReadCommand } from "../shared/wiki-command.ts";
import type { WikiReadAnswer } from "../shared/wiki-command.ts";
import { readRootedTextOptional } from "../shared/wiki-read.ts";
import { checkRecords } from "./rules.ts";
import type { FamilyCheckOptions } from "./rules.ts";
import { surfaceCheckFindings } from "./surface-check.ts";
import type { SurfaceCheckOptions } from "./surface-check.ts";

export type FamilyCheckCommandOptions = FamilyCheckOptions &
  SurfaceCheckOptions;

const archetypeTableFileName = "archetypes.json";

function readArchetypeExtras(
  wikiRoot: string,
):
  | { readonly ok: true; readonly table: ArchetypeExtrasTable | null }
  | { readonly ok: false; readonly path: string; readonly detail: string } {
  const path = join(wikiRoot, archetypeTableFileName);
  const raw = readRootedTextOptional(wikiRoot, archetypeTableFileName);
  if (raw === null) return { ok: true, table: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      path,
      detail: `Invalid JSON: ${errorReason(error)}`,
    };
  }
  const checked = archetypeExtrasTableFrom(parsed);
  if (!checked.ok) {
    return { ok: false, path, detail: checked.detail };
  }
  return { ok: true, table: checked.value };
}

async function answerFamilyCheck(
  cli: string,
  wikiRoot: string,
  options: FamilyCheckCommandOptions,
): Promise<WikiReadAnswer> {
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) {
    return {
      kind: "refused",
      message: `${loaded.path}: ${loaded.detail}`,
    };
  }
  const archetypeExtras = readArchetypeExtras(wikiRoot);
  if (!archetypeExtras.ok) {
    return {
      kind: "refused",
      message: `${archetypeExtras.path}: ${archetypeExtras.detail}`,
    };
  }
  const records = readRecords(wikiRoot);
  const recordFindings = checkRecords(
    records,
    loaded.table,
    options,
    archetypeExtras.table,
  );
  const surfaceOutcome = await surfaceCheckFindings(
    cli,
    wikiRoot,
    loaded.table,
    options,
  );
  if (surfaceOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: surfaceOutcome.message,
    };
  }
  const findings = [...recordFindings, ...surfaceOutcome.findings];
  const noteNameNotApplicable = noteNameNotApplicableCount(
    records,
    loaded.table,
  );
  const noteNoun = records.length === 1 ? "note" : "notes";
  const findingNoun = findings.length === 1 ? "finding" : "findings";
  const notApplicableSuffix =
    noteNameNotApplicable === 0
      ? ""
      : ` (note-name not applicable: ${String(noteNameNotApplicable)})`;
  return {
    message: `Checked ${String(records.length)} ${noteNoun} with ${String(findings.length)} ${findingNoun}${notApplicableSuffix}.`,
    data: {
      notes: records.length,
      findings,
      noteNameNotApplicable,
    },
  };
}

export function familyCheckFor<const Cli extends string>(
  cli: Cli,
  options: FamilyCheckCommandOptions = {},
) {
  const identity: `${Cli}.family.check` = `${cli}.family.check`;
  return wikiReadCommand(
    {
      identity,
      route: ["family", "check"],
      summary:
        "Check every record in the wiki against the note contract and its family's heading rule.",
    },
    wikiInput,
    (wikiRoot) => answerFamilyCheck(cli, wikiRoot, options),
  );
}
