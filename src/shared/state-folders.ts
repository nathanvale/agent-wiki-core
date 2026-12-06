import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { xdgBaseFolder } from "agent-cli-kernel/xdg-base";

export const stateFolderEnvironmentVariables = [
  "XDG_STATE_HOME",
  "HOME",
] as const;

type WikiStateFolders =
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

function lstatIfPresent(target: string): Stats | undefined {
  try {
    return lstatSync(target, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

function realpathIfPresent(target: string): string | undefined {
  try {
    return realpathSync(target);
  } catch {
    return undefined;
  }
}

function readlinkIfPresent(target: string): string | undefined {
  try {
    return readlinkSync(target);
  } catch {
    return undefined;
  }
}

function appendTail(base: string, tail: readonly string[]): string {
  return tail.length === 0 ? base : join(base, ...tail.toReversed());
}

function resolveRealPath(target: string, depth = 0): string {
  const absolute = resolve(target);
  if (depth > 40) return absolute;
  const tail: string[] = [];
  let current = absolute;
  while (true) {
    const info = lstatIfPresent(current);
    if (info !== undefined) {
      if (info.isSymbolicLink()) {
        const rawTarget = readlinkIfPresent(current);
        if (rawTarget === undefined) return appendTail(current, tail);
        const linkTarget = resolve(dirname(current), rawTarget);
        return appendTail(resolveRealPath(linkTarget, depth + 1), tail);
      }
      return appendTail(realpathIfPresent(current) ?? current, tail);
    }
    const parent = dirname(current);
    if (parent === current) return absolute;
    tail.push(basename(current));
    current = parent;
  }
}

function isSameOrInside(candidate: string, root: string): boolean {
  const offset = relative(root, candidate);
  return (
    offset === "" ||
    (offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset))
  );
}

function isWikiRootDirectory(folder: string): boolean {
  const wikiInfo = lstatIfPresent(join(folder, "wiki"));
  if (
    wikiInfo === undefined ||
    wikiInfo.isSymbolicLink() ||
    !wikiInfo.isDirectory()
  ) {
    return false;
  }
  return (
    lstatIfPresent(join(folder, "family-table.json"))?.isFile() === true ||
    lstatIfPresent(join(folder, "item-store-id.json"))?.isFile() === true
  );
}

function isInsideAnyWikiRoot(resolvedPath: string): boolean {
  let current = resolvedPath;
  while (true) {
    if (isWikiRootDirectory(current)) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function landsInsideWikiRoot(
  folders: readonly string[],
  wikiRoot: string | undefined,
): boolean {
  const realWikiRoot =
    wikiRoot === undefined ? undefined : resolveRealPath(wikiRoot);
  return folders.some((folder) => {
    const realFolder = resolveRealPath(folder);
    if (
      realWikiRoot !== undefined &&
      isSameOrInside(realFolder, realWikiRoot)
    ) {
      return true;
    }
    return isInsideAnyWikiRoot(realFolder);
  });
}

function unresolvedFolders(cli: string, message: string): WikiStateFolders {
  const unresolvedBase = join(sep, "unresolved-wiki-state", cli);
  return {
    resolved: false,
    state: join(unresolvedBase, "state"),
    itemStore: join(unresolvedBase, "item-store"),
    message,
  };
}

export function wikiStateFolders(
  cli: string,
  environment: Readonly<Record<string, string | undefined>>,
  wikiRoot?: string,
): WikiStateFolders {
  const base = xdgBaseFolder(environment, "state");
  if (base === undefined) {
    return unresolvedFolders(
      cli,
      "The state folder cannot be resolved: neither XDG_STATE_HOME nor HOME is an absolute path. Repair: set XDG_STATE_HOME to an absolute folder and run the command again.",
    );
  }
  const state = join(base, cli, "state");
  const itemStore = join(base, cli, "item-store");
  if (landsInsideWikiRoot([base, state, itemStore], wikiRoot)) {
    return unresolvedFolders(
      cli,
      "The state folder cannot be inside a wiki root. Repair: set XDG_STATE_HOME to an absolute folder outside the wiki and run the command again.",
    );
  }
  return { resolved: true, state, itemStore };
}

export function stateReportIdentity<const Cli extends string>(
  cli: Cli,
): `${Cli}.state.report` {
  return `${cli}.state.report`;
}

export function wikiStateStep<const Cli extends string>(
  cli: Cli,
  reason: string,
) {
  return {
    handoff: {
      owner: "human",
      reason,
      inspect: [
        {
          kind: "command",
          command: stateReportIdentity(cli),
          args: [],
        },
      ],
    },
  } as const;
}
