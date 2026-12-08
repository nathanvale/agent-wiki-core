import { lstatSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { errorCode } from "./rumdl-config.ts";

export type RootPair = {
  readonly resolvedRoot: string;
  readonly realRoot: string;
};

export function readEntryInfoOptional(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

function realpathOptional(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

export function relativeInsideRoot(
  root: string,
  target: string,
): string | undefined {
  const rel = relative(root, target);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return undefined;
  }
  return rel;
}

export function resolveRootPair(
  wikiRoot: string,
):
  | { readonly kind: "ok"; readonly root: RootPair }
  | { readonly kind: "missing" }
  | { readonly kind: "not-folder" } {
  const realRoot = realpathOptional(wikiRoot);
  if (realRoot === undefined) return { kind: "missing" };
  const info = readEntryInfoOptional(realRoot);
  if (info === undefined) return { kind: "missing" };
  if (!info.isDirectory()) return { kind: "not-folder" };
  const lexicalRoot = resolve(wikiRoot);
  const resolvedRoot =
    realpathOptional(lexicalRoot) === realRoot ? lexicalRoot : realRoot;
  return { kind: "ok", root: { resolvedRoot, realRoot } };
}
