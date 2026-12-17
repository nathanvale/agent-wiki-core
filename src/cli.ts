import type { CauseTable } from "agent-cli-kernel";
import { commonCauses, contractFor, runProcess } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { commands, coreState } from "./commands.ts";
import {
  usePathParser,
  wikiCoreCauses,
  wikiHelpFor,
} from "./commands/mount.ts";

const coreCauses = {
  ...commonCauses,
  ...wikiCoreCauses,
} as const satisfies CauseTable;

function buildContract() {
  const contract = contractFor({
    cli: "agent-wiki-core",
    help: wikiHelpFor("agent-wiki-core", { commands }),
    commands,
    causes: coreCauses,
    installedAddons: ["programs", "diagnostics", "state"],
    state: coreState.descriptor,
  });
  usePathParser(contract.boundary.path);
  return contract;
}

if (import.meta.main) {
  await runProcess(buildContract(), {
    addons: {
      programs: programsAddon(),
      diagnostics: diagnosticsAddon({
        cli: "agent-wiki-core",
        environment: process.env,
        argv: process.argv.slice(2),
      }),
    },
    emergencyRecord: coreState.emergencyRecord,
  })(process.argv.slice(2));
}
