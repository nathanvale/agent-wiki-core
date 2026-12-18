import type { FamilyTable } from "../family-table/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import {
  readRootedTextRequired,
  walkWikiOrThrow,
} from "../shared/wiki-read.ts";
import { textOrder } from "../shared/text/rules.ts";
import type { InstalledFamilyTemplate } from "./rules.ts";
import { renderFamilyTemplates } from "./template/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export function readFamilyTableWithRepair(
  wikiRoot: string,
):
  | { readonly ok: true; readonly table: FamilyTable }
  | { readonly ok: false; readonly message: string } {
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) {
    return {
      ok: false,
      message: refusalLine({
        problem: `${loaded.path}: ${loaded.detail}`,
        repair: `create or correct ${loaded.path} and run the command again.`,
      }),
    };
  }
  return { ok: true, table: loaded.table };
}

export function loadRenderedFamilyTemplates(wikiRoot: string):
  | {
      readonly ok: true;
      readonly table: FamilyTable;
      readonly familyTemplates: Readonly<Record<string, string>>;
    }
  | { readonly ok: false; readonly message: string } {
  const loaded = readFamilyTableWithRepair(wikiRoot);
  if (!loaded.ok) {
    return loaded;
  }
  return {
    ok: true,
    table: loaded.table,
    familyTemplates: renderFamilyTemplates(loaded.table),
  };
}

export function readInstalledFamilyTemplates(
  wikiRoot: string,
): InstalledFamilyTemplate[] {
  const folderTemplates: InstalledFamilyTemplate[] = [];
  const filePaths = walkWikiOrThrow(wikiRoot, {
    folders: ["templates"],
    includeEntry: (name) => name.endsWith(".md"),
    handleDirectory: (name, wikiRelativePath) => {
      if (!name.endsWith(".md")) return "traverse";
      folderTemplates.push({ path: wikiRelativePath, text: null });
      return "stop";
    },
  });
  const fileTemplates: InstalledFamilyTemplate[] = filePaths.map((path) => ({
    path,
    text: readRootedTextRequired(wikiRoot, path),
  }));
  return [...fileTemplates, ...folderTemplates].sort((left, right) =>
    textOrder(left.path, right.path),
  );
}
