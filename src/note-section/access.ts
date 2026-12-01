import { readFamilyTable } from "../shared/family-table.ts";
import { selectItemStore } from "../shared/item-store/identity.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import { wikiStateFolders } from "../shared/state-folders.ts";
import { createBrandedSectionAccess } from "../note-surface/rules.ts";
import type {
  NoteSurfaceFactory,
  SectionAccess,
  SectionHeading,
  SurfaceFault,
} from "../note-surface/rules.ts";

const stateReportSuffix = ".state.report";

export type SectionAccessOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly ingestion?: {
    readonly families: readonly string[];
    readonly state: {
      readonly descriptor: {
        readonly ifNoResult: {
          readonly step: {
            readonly kind: string;
            readonly command?: string;
          };
        };
      };
    };
  };
  readonly noteSurface?: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
};

export type SectionStoreConfig = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
};

export type SectionAccessContext = {
  readonly wikiRoot: string;
  readonly store: SectionStoreConfig | null;
};

export type ResolvedSectionStore =
  | { readonly kind: "store"; readonly selection: ItemStoreSelection }
  | { readonly kind: "none" }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

const accessContextMap = new WeakMap<SectionAccess, SectionAccessContext>();

function cliNameFromIngestion(
  ingestion: NonNullable<SectionAccessOptions["ingestion"]>,
): string {
  const step = ingestion.state.descriptor.ifNoResult.step;
  if (
    step.kind !== "command" ||
    typeof step.command !== "string" ||
    !step.command.endsWith(stateReportSuffix)
  ) {
    throw new Error(
      "The ingestion option's state add-on must report through stateReportIdentity(cli).",
    );
  }
  const cli = step.command.slice(0, -stateReportSuffix.length);
  if (cli === "") {
    throw new Error(
      "The ingestion option's state add-on must carry a non-empty CLI name.",
    );
  }
  return cli;
}

function familiesForMount(
  wikiRoot: string,
  options: SectionAccessOptions,
): readonly string[] {
  const loaded = readFamilyTable(wikiRoot);
  if (loaded.ok) {
    return loaded.table.families.map((entry) => entry.family);
  }
  return options.ingestion?.families ?? [];
}

export function createSectionAccessFor(
  options: SectionAccessOptions,
  wikiRoot: string,
): SectionAccess {
  if (options.noteSurface === undefined) {
    throw new Error(
      "WikiCoreOptions.noteSurface is required to create section access.",
    );
  }
  const surface = options.noteSurface({
    wikiRoot,
    families: familiesForMount(wikiRoot, options),
  });
  const access = createBrandedSectionAccess(
    surface,
    options.commandOwnedSections ?? [],
  );
  const store: SectionStoreConfig | null =
    options.ingestion === undefined
      ? null
      : {
          cli: cliNameFromIngestion(options.ingestion),
          environment: options.environment,
        };
  accessContextMap.set(access, { wikiRoot, store });
  return access;
}

export function sectionContextOf(
  access: SectionAccess,
): SectionAccessContext | null {
  return accessContextMap.get(access) ?? null;
}

export function resolveSectionStore(
  context: SectionAccessContext,
  requirePresent: boolean,
): ResolvedSectionStore {
  if (context.store === null) {
    if (!requirePresent) return { kind: "none" };
    return {
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair:
          "Enable ingestion on WikiCoreOptions before writing sealed section blocks.",
      },
    };
  }
  const folders = wikiStateFolders(
    context.store.cli,
    context.store.environment,
    context.wikiRoot,
  );
  if (!folders.resolved) {
    return {
      kind: "refused",
      fault: { kind: "unavailable", repair: folders.message },
    };
  }
  const selected = selectItemStore(context.wikiRoot, folders.itemStore);
  if (!selected.ok) {
    if (!requirePresent && selected.reason === "missing") {
      return { kind: "none" };
    }
    return {
      kind: "refused",
      fault: { kind: "unavailable", repair: selected.message },
    };
  }
  return { kind: "store", selection: selected.selection };
}
