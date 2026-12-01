import { join, sep } from "node:path";
import { xdgBaseFolder } from "agent-cli-kernel/xdg-base";

export const stateFolderEnvironmentVariables = [
  "XDG_STATE_HOME",
  "HOME",
] as const;

export type WikiStateFolders =
  | {
      readonly resolved: true;
      readonly state: string;
      readonly itemStore: string;
    }
  | {
      readonly resolved: false;
      readonly state: string;
      readonly itemStore: string;
      readonly message: string;
    };

export function wikiStateFolders(
  cli: string,
  environment: Readonly<Record<string, string | undefined>>,
): WikiStateFolders {
  const base = xdgBaseFolder(environment, "state");
  if (base === undefined) {
    const unresolvedBase = join(sep, "unresolved-wiki-state", cli);
    return {
      resolved: false,
      state: join(unresolvedBase, "state"),
      itemStore: join(unresolvedBase, "item-store"),
      message:
        "The state folder cannot be resolved: neither XDG_STATE_HOME nor HOME is an absolute path. Repair: set XDG_STATE_HOME to an absolute folder and run the command again.",
    };
  }
  return {
    resolved: true,
    state: join(base, cli, "state"),
    itemStore: join(base, cli, "item-store"),
  };
}

export function stateReportIdentity<const Cli extends string>(
  cli: Cli,
): `${Cli}.state.report` {
  return `${cli}.state.report`;
}
