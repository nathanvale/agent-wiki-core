import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
  sep,
} from "node:path";
import { xdgBaseFolder } from "agent-cli-kernel/xdg-base";
import { z } from "zod";
import { errorCode } from "./rumdl-config.ts";
import { refusalLine } from "./refusal-line.ts";

const suiteFolderPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const suiteFolderShape = z
  .string()
  .regex(suiteFolderPattern)
  .brand<"SuiteFolder">();

export type SuiteFolder = z.infer<typeof suiteFolderShape>;

type SuiteFolderOutcome =
  | { readonly ok: true; readonly value: SuiteFolder }
  | { readonly ok: false; readonly message: string };

const suiteFolderRepair =
  'pass a single folder name starting with an ASCII letter or digit and containing only letters, digits, ".", "_" or "-" (1 to 128 characters) as suite, or omit it.';

export function parseSuiteFolder(value: unknown): SuiteFolderOutcome {
  if (typeof value !== "string") {
    return {
      ok: false,
      message: refusalLine({
        problem: "Invalid suite folder: suite must be a string.",
        repair: suiteFolderRepair,
      }),
    };
  }
  const parsed = suiteFolderShape.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Invalid suite folder: suite "${value}" must be one folder name without path separators.`,
        repair: suiteFolderRepair,
      }),
    };
  }
  return { ok: true, value: parsed.data };
}

type WikiStateFoldersOptions = {
  readonly wikiRoot?: string;
  readonly suite?: string;
};

function stateFolderOverrideVariable(cli: string): string {
  const normalizedCli = cli
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `${normalizedCli}_STATE_DIR`;
}

export function stateFolderEnvironmentVariables(
  cli: string,
): readonly [string, "XDG_STATE_HOME", "HOME"] {
  return [stateFolderOverrideVariable(cli), "XDG_STATE_HOME", "HOME"];
}

type OverrideFolderOutcome =
  | { readonly kind: "absent" }
  | { readonly kind: "resolved"; readonly folder: string }
  | { readonly kind: "invalid"; readonly message: string };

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
  } catch (error) {
    if (errorCode(error) !== undefined) return undefined;
    throw error;
  }
}

function realpathIfPresent(target: string): string | undefined {
  try {
    return realpathSync(target);
  } catch (error) {
    if (errorCode(error) !== undefined) return undefined;
    throw error;
  }
}

function readlinkIfPresent(target: string): string | undefined {
  try {
    return readlinkSync(target);
  } catch (error) {
    if (errorCode(error) !== undefined) return undefined;
    throw error;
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

function resolveOverrideFolder(
  overrideVariable: string,
  environment: Readonly<Record<string, string | undefined>>,
): OverrideFolderOutcome {
  if (!Object.hasOwn(environment, overrideVariable)) {
    return { kind: "absent" };
  }
  const raw = environment[overrideVariable];
  if (raw === undefined) {
    return { kind: "absent" };
  }
  if (raw.trim().length === 0) {
    return {
      kind: "invalid",
      message: refusalLine({
        problem: `The state folder cannot be resolved: ${overrideVariable} is empty and must be an absolute path.`,
        repair: `set ${overrideVariable} to an absolute folder outside any wiki root, or unset it.`,
      }),
    };
  }
  if (!isAbsolute(raw)) {
    return {
      kind: "invalid",
      message: refusalLine({
        problem: `The state folder cannot be resolved: ${overrideVariable} must be an absolute path.`,
        repair: `set ${overrideVariable} to an absolute folder outside any wiki root, or unset it.`,
      }),
    };
  }
  return { kind: "resolved", folder: normalize(raw) };
}

export function wikiStateFolders(
  cli: string,
  environment: Readonly<Record<string, string | undefined>>,
  options?: string | WikiStateFoldersOptions,
): WikiStateFolders {
  const wikiRoot = typeof options === "string" ? options : options?.wikiRoot;
  const rawSuite = typeof options === "string" ? undefined : options?.suite;
  let suite: SuiteFolder | undefined;
  if (rawSuite !== undefined) {
    const parsedSuite = parseSuiteFolder(rawSuite);
    if (!parsedSuite.ok) {
      return unresolvedFolders(cli, parsedSuite.message);
    }
    suite = parsedSuite.value;
  }
  const overrideVariable = stateFolderOverrideVariable(cli);
  const override = resolveOverrideFolder(overrideVariable, environment);
  switch (override.kind) {
    case "invalid":
      return unresolvedFolders(cli, override.message);
    case "resolved": {
      const state = join(override.folder, "state");
      const itemStore = join(override.folder, "item-store");
      if (landsInsideWikiRoot([override.folder, state, itemStore], wikiRoot)) {
        return unresolvedFolders(
          cli,
          refusalLine({
            problem: "The state folder cannot be inside a wiki root.",
            repair: `set ${overrideVariable} to an absolute folder outside the wiki, or unset it, and run the command again.`,
          }),
        );
      }
      return { resolved: true, state, itemStore };
    }
    case "absent":
      break;
    default: {
      const unhandled: never = override;
      return unhandled;
    }
  }
  const base = xdgBaseFolder(environment, "state");
  if (base === undefined) {
    return unresolvedFolders(
      cli,
      refusalLine({
        problem:
          "The state folder cannot be resolved: neither XDG_STATE_HOME nor HOME is an absolute path.",
        repair:
          "set XDG_STATE_HOME to an absolute folder and run the command again.",
      }),
    );
  }
  const cliBase =
    suite === undefined ? join(base, cli) : join(base, suite, cli);
  const state = join(cliBase, "state");
  const itemStore = join(cliBase, "item-store");
  if (landsInsideWikiRoot([base, cliBase, state, itemStore], wikiRoot)) {
    return unresolvedFolders(
      cli,
      refusalLine({
        problem: "The state folder cannot be inside a wiki root.",
        repair:
          "set XDG_STATE_HOME to an absolute folder outside the wiki and run the command again.",
      }),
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
