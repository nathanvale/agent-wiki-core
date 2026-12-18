import { renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { stagePathForMove } from "./note-hashes.ts";
import type { MoveSnapshot } from "./note-hashes.ts";
import { readRootedBytesOptional } from "./wiki-read.ts";
import {
  WikiWriteRefusal,
  assertFolderIdentity,
  assertPlainFileEntry,
  commitFolderOnDisk,
  pathStepsInsideRoot,
  readFolderIdentity,
  removeRootedFile,
  requireWriteRootPair,
  walkParentFolders,
} from "./wiki-write-paths.ts";
import type { FolderIdentity, WikiWriteSeam } from "./wiki-write-paths.ts";
import { refusalLine } from "./refusal-line.ts";

type MoveEntryPlan = {
  readonly from: string;
  readonly stage: string;
  readonly to: string;
  readonly bytes: Buffer;
  readonly fromPath: string;
  readonly stagePath: string;
  readonly toPath: string;
  readonly fromParentSegments: readonly string[];
  readonly stageParentSegments: readonly string[];
  readonly toParentSegments: readonly string[];
  readonly fromFolder: FolderIdentity;
  readonly tempTo: string;
  readonly tempFrom: string;
};

type ReadyMoveEntry = MoveEntryPlan & {
  readonly stageFolder: FolderIdentity;
  readonly toFolder: FolderIdentity;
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
  const fromParentSegments = fromSegments.slice(0, -1);
  const stageParentSegments = stageSegments.slice(0, -1);
  const toParentSegments = toSegments.slice(0, -1);

  const fromFolder = readFolderIdentity(
    realRoot,
    fromParentSegments,
    move.from,
  );
  walkParentFolders(realRoot, toParentSegments, move.to, "allow-missing");
  walkParentFolders(realRoot, stageParentSegments, stage, "allow-missing");

  const bytes = readRootedBytesOptional(realRoot, move.from);
  if (bytes === null) {
    throw new WikiWriteRefusal(
      move.from,
      "missing-file",
      refusalLine({
        problem: `Missing source file ${move.from}.`,
        repair: "restore the source file and retry.",
      }),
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
    stage,
    to: move.to,
    bytes,
    fromPath,
    stagePath,
    toPath,
    fromParentSegments,
    stageParentSegments,
    toParentSegments,
    fromFolder,
    tempTo,
    tempFrom,
  };
}

function assertMoveFolders(realRoot: string, plan: ReadyMoveEntry): void {
  assertFolderIdentity(
    realRoot,
    plan.fromParentSegments,
    plan.from,
    plan.fromFolder,
  );
  assertFolderIdentity(
    realRoot,
    plan.stageParentSegments,
    plan.stage,
    plan.stageFolder,
  );
  assertFolderIdentity(realRoot, plan.toParentSegments, plan.to, plan.toFolder);
}

export function moveRootedFiles(
  wikiRoot: string,
  moves: readonly { readonly from: string; readonly to: string }[],
  tempPathFor: (relativePath: string) => string,
  fileSeam?: WikiWriteSeam,
): readonly MoveSnapshot[] {
  const root = requireWriteRootPair(wikiRoot);
  const { realRoot } = root;
  const plans = moves.map((move) => planMoveEntry(root, move, tempPathFor));
  const rename = fileSeam?.rename ?? renameSync;
  const touchedFolders = new Set<string>();
  const readyPlans: ReadyMoveEntry[] = [];
  for (const plan of plans) {
    walkParentFolders(
      realRoot,
      plan.toParentSegments,
      plan.to,
      "create",
      fileSeam,
    );
    walkParentFolders(
      realRoot,
      plan.stageParentSegments,
      plan.stage,
      "create",
      fileSeam,
    );
    const stageFolder = readFolderIdentity(
      realRoot,
      plan.stageParentSegments,
      plan.stage,
    );
    const toFolder = readFolderIdentity(
      realRoot,
      plan.toParentSegments,
      plan.to,
    );
    readyPlans.push({ ...plan, stageFolder, toFolder });
    touchedFolders.add(dirname(plan.fromPath));
    touchedFolders.add(dirname(plan.toPath));
  }
  for (const plan of readyPlans) {
    assertMoveFolders(realRoot, plan);
    assertPlainFileEntry(plan.fromPath, realRoot, plan.from);
    assertPlainFileEntry(plan.stagePath, realRoot, plan.stage);
    rename(plan.fromPath, plan.stagePath);
  }
  for (const plan of readyPlans) {
    assertMoveFolders(realRoot, plan);
    assertPlainFileEntry(plan.stagePath, realRoot, plan.stage);
    assertPlainFileEntry(plan.toPath, realRoot, plan.to);
    rename(plan.stagePath, plan.toPath);
    removeRootedFile(root, plan.tempTo);
  }
  const targets = new Set(readyPlans.map((plan) => plan.to));
  for (const plan of readyPlans) {
    if (!targets.has(plan.from)) {
      removeRootedFile(root, plan.tempFrom);
    }
  }
  for (const folder of touchedFolders) {
    commitFolderOnDisk(folder, fileSeam);
  }
  return readyPlans.map(({ from, to, bytes }) => ({ from, to, bytes }));
}
