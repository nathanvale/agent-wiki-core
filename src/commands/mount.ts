import { familyCheckFor } from "../family/check.ts";
import { familyDriftFor } from "../family/drift.ts";
import { familyExampleFor } from "../family/example.ts";
import { familyListFor } from "../family/list.ts";
import { familyRenderFor } from "../family/render.ts";
import type { FamilyCheckOptions } from "../family/rules.ts";
import { noteCheckFor } from "../note/check.ts";
import type { NoteCheckOptions } from "../note/check.ts";

export type WikiCoreOptions = NoteCheckOptions & FamilyCheckOptions;

export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions,
) {
  return [
    noteCheckFor(cli, options),
    familyCheckFor(cli, options),
    familyDriftFor(cli),
    familyExampleFor(cli),
    familyListFor(cli),
    familyRenderFor(cli),
  ] as const;
}

export type {
  CrossRecordRules,
  NoteRules,
  WikiRuleFinding,
} from "../family/rules.ts";

export { notesCauses as wikiCoreCauses } from "../note/causes.ts";
export { programPath, usePathParser } from "../shared/program-path.ts";
export {
  noInput,
  preconditionUnmet,
  refused,
  report,
  stringOption,
  succeeded,
  wikiInput,
  wikiOption,
  wikiReadCommand,
  wikiStations,
  withWikiRoot,
} from "../shared/wiki-command.ts";
