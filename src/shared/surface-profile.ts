import type {
  NoteSurfaceFactory,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import { wikiRootRefusal } from "./wiki-walk.ts";

export type SurfaceRootProfile = Pick<SurfaceProfile, "surface" | "notes">;

const defaultSurfaceRootProfile: SurfaceRootProfile = Object.freeze({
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

export function wikiRootRefusalFor(
  wikiRoot: string,
  profile: Pick<SurfaceProfile, "notes"> = defaultSurfaceRootProfile,
): string | null {
  switch (profile.notes) {
    case "files":
    case "remote":
      return wikiRootRefusal(wikiRoot);
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}
