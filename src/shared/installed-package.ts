import { realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import { join, sep } from "node:path";
import type { RootedRefusal } from "agent-cli-kernel/rooted-file";
import { readEntryInfoOptional, relativeInsideRoot } from "./rooted-paths.ts";
import { errorCode } from "./rumdl-config.ts";
import { refusalLine } from "./refusal-line.ts";

type InstalledPackageRefusalReason = Extract<
  RootedRefusal["reason"],
  "linked-folder" | "not-regular" | "symbolic-link" | "outside-root"
>;

type InstalledPackageFolderOutcome =
  | { readonly kind: "missing" }
  | {
      readonly kind: "folder";
      readonly folderPath: string;
      readonly isLinked: boolean;
    }
  | {
      readonly kind: "refused";
      readonly reason: InstalledPackageRefusalReason;
      readonly message: string;
    };

type InstalledPackagePathSplit = {
  readonly packageSegments: readonly string[];
  readonly interiorParentSegments: readonly string[];
  readonly leafName: string;
};

type ResolvedInstalledPackageFile = {
  readonly baseFolder: string;
  readonly parentSegments: readonly string[];
  readonly targetPath: string;
  readonly packageSegments: readonly string[] | null;
};

type ResolveInstalledPackageFileOutcome =
  | { readonly kind: "missing" }
  | {
      readonly kind: "target";
      readonly resolved: ResolvedInstalledPackageFile;
    }
  | {
      readonly kind: "refused";
      readonly reason: InstalledPackageRefusalReason;
      readonly message: string;
    };

type RecheckInstalledPackageFileOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "missing" }
  | {
      readonly kind: "refused";
      readonly reason: InstalledPackageRefusalReason;
      readonly message: string;
    };

type RealpathPackageTargetOutcome =
  | { readonly kind: "ok"; readonly targetPath: string }
  | { readonly kind: "unresolvable" }
  | { readonly kind: "denied" };

function realpathPackageTarget(path: string): RealpathPackageTargetOutcome {
  try {
    return { kind: "ok", targetPath: realpathSync.native(path) };
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ELOOP" || code === "ENOTDIR") {
      return { kind: "unresolvable" };
    }
    if (code === "EACCES") {
      return { kind: "denied" };
    }
    throw error;
  }
}

function walkStrictAncestors(
  realRoot: string,
  parentSegments: readonly string[],
  originalPath: string,
): RecheckInstalledPackageFileOutcome {
  const rootEntry = readEntryInfoOptional(realRoot);
  if (rootEntry === undefined) return { kind: "missing" };
  if (rootEntry.isSymbolicLink()) {
    return {
      kind: "refused",
      reason: "linked-folder",
      message: refusalLine({
        problem: `${originalPath} crosses linked folder ${realRoot}.`,
        repair: `replace the symbolic link with a real folder inside ${realRoot}.`,
      }),
    };
  }
  if (!rootEntry.isDirectory()) {
    return {
      kind: "refused",
      reason: "not-regular",
      message: refusalLine({
        problem: `${realRoot} is not a folder.`,
        repair: "pass an existing folder as the root.",
      }),
    };
  }
  let current = realRoot;
  for (const segment of parentSegments) {
    current = join(current, segment);
    const entry = readEntryInfoOptional(current);
    if (entry === undefined) return { kind: "missing" };
    if (entry.isSymbolicLink()) {
      return {
        kind: "refused",
        reason: "linked-folder",
        message: refusalLine({
          problem: `${originalPath} crosses linked folder ${current}.`,
          repair: `replace the symbolic link with a real folder inside ${realRoot}.`,
        }),
      };
    }
    if (!entry.isDirectory()) {
      return {
        kind: "refused",
        reason: "not-regular",
        message: refusalLine({
          problem: `${originalPath} has non-folder ancestor ${current}.`,
          repair: "pass a file path whose parent levels are folders.",
        }),
      };
    }
  }
  return { kind: "ok" };
}

function splitInstalledPackagePath(
  segments: readonly string[],
): InstalledPackagePathSplit | null {
  if (segments[0] !== "node_modules") return null;
  const first = segments[1];
  if (first === undefined || first.startsWith(".")) return null;
  if (first.startsWith("@")) {
    const second = segments[2];
    const leafName = segments[segments.length - 1];
    if (
      first.length <= 1 ||
      second === undefined ||
      second.startsWith(".") ||
      segments.length < 4 ||
      leafName === undefined
    ) {
      return null;
    }
    return {
      packageSegments: [first, second],
      interiorParentSegments: segments.slice(3, -1),
      leafName,
    };
  }
  const leafName = segments[segments.length - 1];
  if (segments.length < 3 || leafName === undefined) return null;
  return {
    packageSegments: [first],
    interiorParentSegments: segments.slice(2, -1),
    leafName,
  };
}

function resolveLinkedPackageTarget(input: {
  readonly canonicalNodeModulesPath: string;
  readonly canonicalEntryPath: string;
  readonly realRoot: string;
  readonly originalPath: string;
}): InstalledPackageFolderOutcome {
  const {
    canonicalNodeModulesPath,
    canonicalEntryPath,
    realRoot,
    originalPath,
  } = input;
  const resolved = realpathPackageTarget(canonicalEntryPath);
  if (resolved.kind === "denied") {
    return {
      kind: "refused",
      reason: "linked-folder",
      message: refusalLine({
        problem: `${originalPath} crosses linked folder ${canonicalEntryPath} whose realpath failed with EACCES.`,
        repair: `fix folder permissions inside ${canonicalNodeModulesPath} or reinstall dependencies with bun install --frozen-lockfile.`,
      }),
    };
  }
  if (resolved.kind === "unresolvable") {
    return {
      kind: "refused",
      reason: "linked-folder",
      message: refusalLine({
        problem: `${originalPath} crosses linked folder ${canonicalEntryPath} whose target cannot be resolved inside ${canonicalNodeModulesPath}.`,
        repair: `reinstall dependencies with bun install --frozen-lockfile or replace the symbolic link with a real folder inside ${realRoot}.`,
      }),
    };
  }
  const resolvedTarget = resolved.targetPath;
  const relInsideNodeModules = relativeInsideRoot(
    canonicalNodeModulesPath,
    resolvedTarget,
  );
  if (relInsideNodeModules === undefined || relInsideNodeModules === "") {
    return {
      kind: "refused",
      reason: "linked-folder",
      message: refusalLine({
        problem: `${originalPath} crosses linked folder ${canonicalEntryPath} pointing outside ${canonicalNodeModulesPath}.`,
        repair: `reinstall dependencies with bun install --frozen-lockfile or replace the symbolic link with a real folder inside ${realRoot}.`,
      }),
    };
  }
  const targetInfo = readEntryInfoOptional(resolvedTarget);
  if (targetInfo === undefined || targetInfo.isSymbolicLink()) {
    return {
      kind: "refused",
      reason: "linked-folder",
      message: refusalLine({
        problem: `${originalPath} crosses linked folder ${canonicalEntryPath} whose target is not a real folder inside ${canonicalNodeModulesPath}.`,
        repair: `reinstall dependencies with bun install --frozen-lockfile or replace the symbolic link with a real folder inside ${realRoot}.`,
      }),
    };
  }
  if (!targetInfo.isDirectory()) {
    return {
      kind: "refused",
      reason: "not-regular",
      message: refusalLine({
        problem: `${originalPath} has non-folder ancestor ${canonicalEntryPath}.`,
        repair: "pass a file path whose parent levels are folders.",
      }),
    };
  }
  return { kind: "folder", folderPath: resolvedTarget, isLinked: true };
}

export function resolvePackageFolderEntry(input: {
  readonly nodeModulesPath: string;
  readonly entryPath: string;
  readonly realRoot: string;
  readonly originalPath: string;
}): InstalledPackageFolderOutcome {
  const { nodeModulesPath, entryPath, realRoot, originalPath } = input;
  const relNodeModules = relativeInsideRoot(realRoot, nodeModulesPath);
  if (relNodeModules !== "node_modules") {
    return {
      kind: "refused",
      reason: "linked-folder",
      message: refusalLine({
        problem: `${originalPath} crosses linked folder ${nodeModulesPath} outside ${realRoot}.`,
        repair: `reinstall dependencies with bun install --frozen-lockfile or replace the symbolic link with a real folder inside ${realRoot}.`,
      }),
    };
  }
  const relEntry = relativeInsideRoot(nodeModulesPath, entryPath);
  if (relEntry === undefined || relEntry === "") {
    return {
      kind: "refused",
      reason: "linked-folder",
      message: refusalLine({
        problem: `${originalPath} crosses linked folder ${entryPath} outside ${nodeModulesPath}.`,
        repair: `reinstall dependencies with bun install --frozen-lockfile or replace the symbolic link with a real folder inside ${realRoot}.`,
      }),
    };
  }
  const entrySegments = relEntry.split(sep);
  const parentCheck = walkStrictAncestors(
    realRoot,
    ["node_modules", ...entrySegments.slice(0, -1)],
    originalPath,
  );
  if (parentCheck.kind !== "ok") return parentCheck;
  const canonicalNodeModulesPath = join(realRoot, "node_modules");
  const canonicalEntryPath = join(canonicalNodeModulesPath, ...entrySegments);
  const entry = readEntryInfoOptional(canonicalEntryPath);
  if (entry === undefined) return { kind: "missing" };
  if (entry.isDirectory()) {
    return { kind: "folder", folderPath: canonicalEntryPath, isLinked: false };
  }
  if (entry.isSymbolicLink()) {
    return resolveLinkedPackageTarget({
      canonicalNodeModulesPath,
      canonicalEntryPath,
      realRoot,
      originalPath,
    });
  }
  return {
    kind: "refused",
    reason: "not-regular",
    message: refusalLine({
      problem: `${originalPath} has non-folder ancestor ${canonicalEntryPath}.`,
      repair: "pass a file path whose parent levels are folders.",
    }),
  };
}

export function resolveInstalledPackageFolder(input: {
  readonly realRoot: string;
  readonly packageSegments: readonly string[];
  readonly originalPath: string;
}): InstalledPackageFolderOutcome {
  const { realRoot, packageSegments, originalPath } = input;
  if (packageSegments.length === 0) return { kind: "missing" };
  const nodeModulesPath = join(realRoot, "node_modules");
  return resolvePackageFolderEntry({
    nodeModulesPath,
    entryPath: join(nodeModulesPath, ...packageSegments),
    realRoot,
    originalPath,
  });
}

export function resolveInstalledPackageFile(input: {
  readonly realRoot: string;
  readonly segments: readonly string[];
  readonly originalPath: string;
}): ResolveInstalledPackageFileOutcome {
  const { realRoot, segments, originalPath } = input;
  const split = splitInstalledPackagePath(segments);
  if (split === null) {
    const parentSegments = segments.slice(0, -1);
    const walked = walkStrictAncestors(realRoot, parentSegments, originalPath);
    if (walked.kind !== "ok") return walked;
    return {
      kind: "target",
      resolved: {
        baseFolder: realRoot,
        parentSegments,
        targetPath: join(realRoot, ...segments),
        packageSegments: null,
      },
    };
  }
  const resolvedFolder = resolveInstalledPackageFolder({
    realRoot,
    packageSegments: split.packageSegments,
    originalPath,
  });
  if (resolvedFolder.kind !== "folder") return resolvedFolder;
  const walked = walkStrictAncestors(
    resolvedFolder.folderPath,
    split.interiorParentSegments,
    originalPath,
  );
  if (walked.kind !== "ok") return walked;
  return {
    kind: "target",
    resolved: {
      baseFolder: resolvedFolder.folderPath,
      parentSegments: split.interiorParentSegments,
      targetPath: join(
        resolvedFolder.folderPath,
        ...split.interiorParentSegments,
        split.leafName,
      ),
      packageSegments: split.packageSegments,
    },
  };
}

export function verifyInstalledPackageFile(input: {
  readonly status: Stats;
  readonly resolved: ResolvedInstalledPackageFile;
  readonly realRoot: string;
  readonly originalPath: string;
}): RecheckInstalledPackageFileOutcome {
  const { status, resolved, realRoot, originalPath } = input;
  if (resolved.packageSegments !== null) {
    const recheckedFolder = resolveInstalledPackageFolder({
      realRoot,
      packageSegments: resolved.packageSegments,
      originalPath,
    });
    if (recheckedFolder.kind !== "folder") return recheckedFolder;
    if (recheckedFolder.folderPath !== resolved.baseFolder) {
      return {
        kind: "refused",
        reason: "outside-root",
        message: refusalLine({
          problem: `${originalPath} changed between open and verification.`,
          repair: "retry once nothing is replacing the path.",
        }),
      };
    }
  }
  const walked = walkStrictAncestors(
    resolved.baseFolder,
    resolved.parentSegments,
    originalPath,
  );
  if (walked.kind !== "ok") return walked;
  const entry = readEntryInfoOptional(resolved.targetPath);
  if (entry === undefined) return { kind: "missing" };
  if (entry.isSymbolicLink()) {
    return {
      kind: "refused",
      reason: "symbolic-link",
      message: refusalLine({
        problem: `${originalPath} is a symbolic link.`,
        repair: `replace the link with a regular file inside ${realRoot}.`,
      }),
    };
  }
  if (entry.dev !== status.dev || entry.ino !== status.ino) {
    return {
      kind: "refused",
      reason: "outside-root",
      message: refusalLine({
        problem: `${originalPath} changed between open and verification.`,
        repair: "retry once nothing is replacing the path.",
      }),
    };
  }
  return { kind: "ok" };
}
