import { renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { stagePathForMove } from "./note-hashes.ts";
import type { MoveSnapshot } from "./note-hashes.ts";
import { readRootedBytesOptional } from "./wiki-read.ts";
import {
  WikiWriteRefusal,
  assertPlainFileEntry,
  commitFolderOnDisk,
  pathStepsInsideRoot,
  removeRootedFile,
  resolveRootPair,
  walkParentFolders,
} from "./wiki-write-paths.ts";
import type { WikiWriteSeam } from "./wiki-write-paths.ts";

type MoveEntryPlan = {
  readonly from: string;
  readonly to: string;
  readonly bytes: Buffer;
  readonly fromPath: string;
  readonly stagePath: string;
  readonly toPath: string;
  readonly toParentSegments: readonly string[];
  readonly tempTo: string;
  readonly tempFrom: string;
};

function planMoveEntry(
  root: { readonly resolvedRoot: string; readonly realRoot: string },
  move: { readonly from: string; readonly to: string },
  tempPathFor: (relativePath: string) => string,
): MoveEntryPlan {
  const { realRoot } = root;
  const fromSegments = pathStepsInsideRoot(root, move.from);
  const toSegments = pathStepsInsideRoot(root, move.to);
  const stage = stagePathForMove(move.from, move.to);
  const stageSegments = pathStepsInsideRoot(root, stage);
  const tempTo = tempPathFor(move.to);
  const tempToSegments = pathStepsInsideRoot(root, tempTo);
  const tempFrom = tempPathFor(move.from);
  const tempFromSegments = pathStepsInsideRoot(root, tempFrom);

  walkParentFolders(realRoot, fromSegments.slice(0, -1), move.from, "require");
  walkParentFolders(
    realRoot,
    toSegments.slice(0, -1),
    move.to,
    "allow-missing",
  );
  walkParentFolders(
    realRoot,
    stageSegments.slice(0, -1),
    stage,
    "allow-missing",
  );

  const bytes = readRootedBytesOptional(realRoot, move.from);
  if (bytes === null) {
    throw new WikiWriteRefusal(
      move.from,
      "missing-file",
      `Missing source file ${move.from}. Repair: restore the source file and retry.`,
    );
  }
  const fromPath = join(realRoot, ...fromSegments);
  const toPath = join(realRoot, ...toSegments);
  const stagePath = join(realRoot, ...stageSegments);
  const tempToPath = join(realRoot, ...tempToSegments);
  const tempFromPath = join(realRoot, ...tempFromSegments);

  assertPlainFileEntry(fromPath, realRoot, move.from);
  assertPlainFileEntry(toPath, realRoot, move.to);
  assertPlainFileEntry(stagePath, realRoot, stage);
  assertPlainFileEntry(tempToPath, realRoot, tempTo);
  assertPlainFileEntry(tempFromPath, realRoot, tempFrom);

  return {
    from: move.from,
    to: move.to,
    bytes,
    fromPath,
    stagePath,
    toPath,
    toParentSegments: toSegments.slice(0, -1),
    tempTo,
    tempFrom,
  };
}

export function moveRootedFiles(
  wikiRoot: string,
  moves: readonly { readonly from: string; readonly to: string }[],
  tempPathFor: (relativePath: string) => string,
  fileSeam?: WikiWriteSeam,
): readonly MoveSnapshot[] {
  const root = resolveRootPair(wikiRoot);
  const { realRoot } = root;
  const plans = moves.map((move) => planMoveEntry(root, move, tempPathFor));
  const rename = fileSeam?.rename ?? renameSync;
  const touchedFolders = new Set<string>();
  for (const plan of plans) {
    walkParentFolders(
      realRoot,
      plan.toParentSegments,
      plan.to,
      "create",
      fileSeam,
    );
    touchedFolders.add(dirname(plan.fromPath));
    touchedFolders.add(dirname(plan.toPath));
  }
  for (const plan of plans) {
    rename(plan.fromPath, plan.stagePath);
  }
  for (const plan of plans) {
    rename(plan.stagePath, plan.toPath);
    removeRootedFile(root, plan.tempTo);
  }
  const targets = new Set(plans.map((plan) => plan.to));
  for (const plan of plans) {
    if (!targets.has(plan.from)) {
      removeRootedFile(root, plan.tempFrom);
    }
  }
  for (const folder of touchedFolders) {
    commitFolderOnDisk(folder, fileSeam);
  }
  return plans.map(({ from, to, bytes }) => ({ from, to, bytes }));
}
