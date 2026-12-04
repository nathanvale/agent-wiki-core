import { lstatSync } from "node:fs";
import { join } from "node:path";
import type {
  NoteSurfaceFactory,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import { readFamilyTable } from "./family-table.ts";
import { WikiReadRefusal, wikiReadRepairText } from "./wiki-read.ts";
import { statIfPresent, wikiRootRefusal } from "./wiki-walk.ts";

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

function remoteWikiRootRefusal(wikiRoot: string): string | null {
  const rootInfo = statIfPresent(() =>
    lstatSync(wikiRoot, { throwIfNoEntry: false }),
  );
  if (rootInfo?.isSymbolicLink()) {
    return "That path is not a wiki root: it is a symbolic link; a wiki root needs a real folder. Repair: Pass --wiki a real folder.";
  }
  if (rootInfo === undefined || !rootInfo.isDirectory()) {
    return "That path is not a wiki root: it is not a folder. Repair: Pass --wiki a real folder that holds family-table.json.";
  }
  const wikiInfo = statIfPresent(() =>
    lstatSync(join(wikiRoot, "wiki"), { throwIfNoEntry: false }),
  );
  if (
    wikiInfo !== undefined &&
    (wikiInfo.isDirectory() || wikiInfo.isSymbolicLink())
  ) {
    return "That path is not a remote wiki root: it has a wiki/ folder inside it. Repair: Remove wiki/ or mount a file-backed note surface.";
  }
  try {
    const loaded = readFamilyTable(wikiRoot);
    if (!loaded.ok) {
      return `That path is not a wiki root: family-table.json cannot be read (${loaded.detail}). Repair: Create or fix family-table.json in the wiki root and run the command again.`;
    }
  } catch (error) {
    if (error instanceof WikiReadRefusal) {
      return `That path is not a wiki root: ${error.path} cannot be read (${error.reason}). Repair: ${wikiReadRepairText}`;
    }
    throw error;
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
      return `This command reads note files and cannot run on the "${profile.surface}" surface, whose notes are not files. Repair: Run it on a wiki whose note surface stores notes as files, or use family check to check this surface's sections, store and headers.`;
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}
