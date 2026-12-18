import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { wikiInput, wikiReadCommand } from "../shared/wiki-command.ts";
import { refusalLine } from "../shared/refusal-line.ts";

type FamilyListOptions = {
  readonly noteSurface?: NoteSurfaceFactory;
};

export function familyListFor<const Cli extends string>(
  cli: Cli,
  options?: FamilyListOptions,
) {
  const identity: `${Cli}.family.list` = `${cli}.family.list`;
  return wikiReadCommand(
    {
      identity,
      route: ["family", "list"],
      summary:
        "List the families, reserved families, tags, folders and renames in the wiki's family table.",
      group: "Families",
      ...(options?.noteSurface === undefined
        ? {}
        : { noteSurface: options.noteSurface }),
    },
    wikiInput,
    (wikiRoot) => {
      const loaded = readFamilyTable(wikiRoot);
      if (!loaded.ok) {
        return {
          kind: "refused",
          message: refusalLine({
            problem: `${loaded.path}: ${loaded.detail}.`,
            repair: "fix family-table.json and run the command again.",
          }),
        };
      }
      const count = loaded.table.families.length;
      const noun = count === 1 ? "family" : "families";
      return {
        message: `${String(count)} ${noun} declared in family-table.json.`,
        data: loaded.table,
      };
    },
  );
}
