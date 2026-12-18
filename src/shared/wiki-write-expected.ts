import { join } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import {
  WikiWriteRefusal,
  assertPlainFileEntry,
  pathStepsInsideRoot,
  requireWriteRootPair,
  walkParentFolders,
} from "./wiki-write-paths.ts";
import type { WikiWriteRefusalReason } from "./wiki-write-paths.ts";
import { refusalLine } from "./refusal-line.ts";

export type ExpectedRootedFile =
  | { readonly kind: "absent" }
  | { readonly kind: "bytes"; readonly bytes: Uint8Array };

type ExpectedRootedFileOutcome =
  | { readonly kind: "matches" }
  | { readonly kind: "target-changed" }
  | {
      readonly kind: "refused";
      readonly reason: WikiWriteRefusalReason;
      readonly message: string;
    };

function checkTargetBytes(
  realRoot: string,
  relativePath: string,
  expectedBytes: Uint8Array,
): ExpectedRootedFileOutcome {
  const read = readRootedFile(realRoot, relativePath, expectedBytes.byteLength);
  if (read.kind === "missing") {
    return { kind: "target-changed" };
  }
  if (read.kind === "refused") {
    if (read.reason === "over-limit") {
      return { kind: "target-changed" };
    }
    return { kind: "refused", reason: read.reason, message: read.message };
  }
  return Buffer.from(read.bytes).equals(Buffer.from(expectedBytes))
    ? { kind: "matches" }
    : { kind: "target-changed" };
}

export function resolvePlainRootedEntry(
  wikiRoot: string,
  relativePath: string,
) {
  const root = requireWriteRootPair(wikiRoot);
  const segments = pathStepsInsideRoot(root, relativePath);
  const parentPath = walkParentFolders(
    root.realRoot,
    segments.slice(0, -1),
    relativePath,
    "allow-missing",
  );
  const targetPath = join(root.realRoot, ...segments);
  const entry = assertPlainFileEntry(targetPath, root.realRoot, relativePath);
  return { root, parentPath, targetPath, entry };
}

export function checkExpectedRootedFile(
  wikiRoot: string,
  relativePath: string,
  expected: ExpectedRootedFile,
): ExpectedRootedFileOutcome {
  try {
    const { root, entry } = resolvePlainRootedEntry(wikiRoot, relativePath);
    if (expected.kind === "absent") {
      return entry === undefined
        ? { kind: "matches" }
        : { kind: "target-changed" };
    }
    if (entry === undefined) {
      return { kind: "target-changed" };
    }
    return checkTargetBytes(root.realRoot, relativePath, expected.bytes);
  } catch (error) {
    if (error instanceof WikiWriteRefusal) {
      return {
        kind: "refused",
        reason: error.reason,
        message: error.message,
      };
    }
    throw error;
  }
}

export function resolveWritePaths(
  wikiRoot: string,
  relativePath: string,
  tempRelativePath: string,
): {
  readonly root: { readonly resolvedRoot: string; readonly realRoot: string };
  readonly realRoot: string;
  readonly parentSegments: readonly string[];
  readonly tempParentSegments: readonly string[];
  readonly targetPath: string;
  readonly tempPath: string;
} {
  const root = requireWriteRootPair(wikiRoot);
  const { realRoot } = root;
  const targetSegments = pathStepsInsideRoot(root, relativePath);
  const tempSegments = pathStepsInsideRoot(root, tempRelativePath);
  return {
    root,
    realRoot,
    parentSegments: targetSegments.slice(0, -1),
    tempParentSegments: tempSegments.slice(0, -1),
    targetPath: join(realRoot, ...targetSegments),
    tempPath: join(realRoot, ...tempSegments),
  };
}

export function assertExpectedRootedFile(
  wikiRoot: string,
  relativePath: string,
  expected: ExpectedRootedFile,
): void {
  const outcome = checkExpectedRootedFile(wikiRoot, relativePath, expected);
  if (outcome.kind === "matches") return;
  if (outcome.kind === "target-changed") {
    throw new WikiWriteRefusal(
      relativePath,
      "target-changed",
      refusalLine({
        problem: `${relativePath} changed on disk before write.`,
        repair: `inspect ${relativePath} and retry.`,
      }),
    );
  }
  throw new WikiWriteRefusal(relativePath, outcome.reason, outcome.message);
}
