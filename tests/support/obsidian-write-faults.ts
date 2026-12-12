import { fsyncSync, renameSync } from "node:fs";
import type { WikiWriteSeam } from "../../src/shared/wiki-write.ts";

export const obsidianWriteFaultPoints = [
  "before-temp-file",
  "after-temp-file",
  "after-rename",
] as const;

export type ObsidianWriteFaultPoint = (typeof obsidianWriteFaultPoints)[number];

function plantedFault(faultPoint: ObsidianWriteFaultPoint): Error {
  return new Error(
    `Planted write fault at ${faultPoint}. Repair: none; the test planted it through the file seam.`,
  );
}

export function faultingFileSeam(
  firesAt: (faultPoint: ObsidianWriteFaultPoint) => boolean,
): WikiWriteSeam {
  return {
    fsyncFile: (fd) => {
      if (firesAt("before-temp-file")) throw plantedFault("before-temp-file");
      fsyncSync(fd);
    },
    rename: (fromPath, toPath) => {
      if (firesAt("after-temp-file")) throw plantedFault("after-temp-file");
      renameSync(fromPath, toPath);
      if (firesAt("after-rename")) throw plantedFault("after-rename");
    },
  };
}

export function faultAt(faultPoint: ObsidianWriteFaultPoint): WikiWriteSeam {
  return faultingFileSeam((candidate) => candidate === faultPoint);
}

export function armedFaultSeam(): {
  readonly fileSeam: WikiWriteSeam;
  readonly arm: (faultPoint: ObsidianWriteFaultPoint) => void;
} {
  let armed: ObsidianWriteFaultPoint | null = null;
  return {
    fileSeam: faultingFileSeam((candidate) => {
      if (armed !== candidate) return false;
      armed = null;
      return true;
    }),
    arm: (faultPoint) => {
      armed = faultPoint;
    },
  };
}

export function afterTempFileWrite(action: () => void): WikiWriteSeam {
  return {
    fsyncFile: (fd) => {
      fsyncSync(fd);
      action();
    },
  };
}
