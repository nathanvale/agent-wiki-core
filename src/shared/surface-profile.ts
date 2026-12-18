import { lstatSync } from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";
import type {
  NoteSurfaceFactory,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import { readFamilyTable } from "./family-table.ts";
import { errorReason } from "./rumdl-config.ts";
import { WikiReadRefusal, wikiReadRepairText } from "./wiki-read.ts";
import { statIfPresent, wikiRootRefusal } from "./wiki-walk.ts";
import { refusalLine } from "./refusal-line.ts";

export type SurfaceRootProfile = Pick<SurfaceProfile, "surface" | "notes">;

export const defaultSurfaceRootProfile: SurfaceRootProfile = Object.freeze({
  surface: "obsidian",
  notes: "files",
});

export function surfaceProfileFor(
  noteSurface: NoteSurfaceFactory | undefined,
  wikiRoot: string,
): SurfaceRootProfile {
  if (noteSurface === undefined) {
    return defaultSurfaceRootProfile;
  }
  return noteSurface({ wikiRoot, families: [] }).profile;
}

type StatProbe =
  | { readonly ok: true; readonly info: Stats | undefined }
  | { readonly ok: false; readonly reason: string };

function probeEntry(path: string): StatProbe {
  try {
    return {
      ok: true,
      info: statIfPresent(() => lstatSync(path, { throwIfNoEntry: false })),
    };
  } catch (error) {
    return { ok: false, reason: errorReason(error) };
  }
}

function remoteWikiRootRefusal(wikiRoot: string): string | null {
  const rootProbe = probeEntry(wikiRoot);
  if (!rootProbe.ok) {
    return refusalLine({
      problem: `That path is not a wiki root: ${wikiRoot} cannot be read (${rootProbe.reason}).`,
      repair: `Check permissions on ${wikiRoot} and its parent folder, then run the command again.`,
    });
  }
  const rootInfo = rootProbe.info;
  if (rootInfo?.isSymbolicLink()) {
    return refusalLine({
      problem:
        "That path is not a wiki root: it is a symbolic link; a wiki root needs a real folder.",
      repair: "Pass --wiki a real folder.",
    });
  }
  if (rootInfo === undefined || !rootInfo.isDirectory()) {
    return refusalLine({
      problem: "That path is not a wiki root: it is not a folder.",
      repair: "Pass --wiki a real folder that holds family-table.json.",
    });
  }
  const wikiProbe = probeEntry(join(wikiRoot, "wiki"));
  if (!wikiProbe.ok) {
    return refusalLine({
      problem: `That path is not a wiki root: ${wikiRoot} cannot be read (${wikiProbe.reason}).`,
      repair: `Check permissions on ${wikiRoot}, then run the command again.`,
    });
  }
  const wikiInfo = wikiProbe.info;
  if (
    wikiInfo !== undefined &&
    (wikiInfo.isDirectory() || wikiInfo.isSymbolicLink())
  ) {
    return refusalLine({
      problem:
        "That path is not a remote wiki root: it has a wiki/ folder inside it.",
      repair: "Remove wiki/ or mount a file-backed note surface.",
    });
  }
  try {
    const loaded = readFamilyTable(wikiRoot);
    if (!loaded.ok) {
      return refusalLine({
        problem: `That path is not a wiki root: family-table.json cannot be read (${loaded.detail}).`,
        repair:
          "Create or fix family-table.json in the wiki root and run the command again.",
      });
    }
  } catch (error) {
    if (error instanceof WikiReadRefusal) {
      return refusalLine({
        problem: `That path is not a wiki root: ${error.path} cannot be read (${error.reason}).`,
        repair: `${wikiReadRepairText}`,
      });
    }
    return refusalLine({
      problem: `That path is not a wiki root: ${wikiRoot} cannot be read (${errorReason(error)}).`,
      repair: `Check permissions on ${wikiRoot} and family-table.json, then run the command again.`,
    });
  }
  return null;
}

export function wikiRootRefusalFor(
  wikiRoot: string,
  profile: Pick<SurfaceProfile, "notes"> = defaultSurfaceRootProfile,
): string | null {
  switch (profile.notes) {
    case "files":
      return wikiRootRefusal(wikiRoot);
    case "remote":
      return remoteWikiRootRefusal(wikiRoot);
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}

export function fileNotesRequiredRefusal(
  profile: SurfaceRootProfile,
): string | null {
  switch (profile.notes) {
    case "files":
      return null;
    case "remote":
      return refusalLine({
        problem: `This command reads note files and cannot run on the "${profile.surface}" surface, whose notes are not files.`,
        repair:
          "Run it on a wiki whose note surface stores notes as files, or use family check to check this surface's sections, store and headers.",
      });
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}
