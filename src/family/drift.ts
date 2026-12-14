import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import {
  fileNotesRequiredRefusal,
  surfaceProfileFor,
} from "../shared/surface-profile.ts";
import { wikiInput, wikiReadCommand } from "../shared/wiki-command.ts";
import { changedExampleNames, loadCoreExamples } from "./examples.ts";
import { templateDriftFindings } from "./rules.ts";
import {
  loadRenderedFamilyTemplates,
  readInstalledFamilyTemplates,
} from "./templates.ts";

type FamilyDriftOptions = {
  readonly examplesPath?: string;
  readonly noteSurface?: NoteSurfaceFactory;
};

function driftMessageFor(
  findingCount: number,
  examplesChanged: readonly string[],
): string {
  const noun = findingCount === 1 ? "finding" : "findings";
  const base =
    findingCount === 0
      ? "No template drift found."
      : `${String(findingCount)} template drift ${noun}.`;
  if (examplesChanged.length === 0) return base;
  const label = examplesChanged.length === 1 ? "Example" : "Examples";
  return `${base} ${label} ${examplesChanged.join(", ")} changed in the core.`;
}

export function familyDriftFor<const Cli extends string>(
  cli: Cli,
  options?: FamilyDriftOptions,
) {
  const identity: `${Cli}.family.drift` = `${cli}.family.drift`;
  return wikiReadCommand(
    {
      identity,
      route: ["family", "drift"],
      summary:
        "Compare installed family templates against the wiki's family table.",
      group: "Families",
      ...(options?.noteSurface === undefined
        ? {}
        : { noteSurface: options.noteSurface }),
    },
    wikiInput,
    (wikiRoot) => {
      const fileRefusal = fileNotesRequiredRefusal(
        surfaceProfileFor(options?.noteSurface, wikiRoot),
      );
      if (fileRefusal !== null) {
        return { kind: "refused", message: fileRefusal };
      }
      const rendered = loadRenderedFamilyTemplates(wikiRoot);
      if (!rendered.ok) {
        return { kind: "refused", message: rendered.message };
      }
      const installed = readInstalledFamilyTemplates(wikiRoot);
      const findings = templateDriftFindings(
        rendered.familyTemplates,
        installed,
      );
      const hasInstalledExample = rendered.table.families.some(
        (family) => family.example !== undefined,
      );
      let examplesChanged: readonly string[] = [];
      if (hasInstalledExample) {
        const loadedExamples = loadCoreExamples(options?.examplesPath);
        if (!loadedExamples.ok) {
          return { kind: "refused", message: loadedExamples.message };
        }
        examplesChanged = changedExampleNames(
          rendered.table.families,
          loadedExamples.families,
        );
      }
      return {
        message: driftMessageFor(findings.length, examplesChanged),
        data: {
          findings,
          ...(examplesChanged.length === 0 ? {} : { examplesChanged }),
        },
      };
    },
  );
}
