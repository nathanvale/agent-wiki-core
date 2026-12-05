import type { FamilyTable } from "../family-table/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { resolveOptionalItemStore } from "../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  asyncIterableFrom,
  readErrorSurfaceFault,
} from "../shared/note-surface.ts";
import { createBrandedSectionAccess } from "../note-surface/rules.ts";
import type {
  NoteSurface,
  NoteSurfaceFactory,
  SectionAccess,
  SectionHeading,
  SurfaceFault,
  SurfaceProfile,
} from "../note-surface/rules.ts";

const stateReportSuffix = ".state.report";

type SectionAccessOptions = {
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

type SectionStoreConfig = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
};

type SectionAccessContext = {
  readonly wikiRoot: string;
  readonly store: SectionStoreConfig | null;
  readonly mountFault: SurfaceFault | null;
};

type ResolvedSectionStore =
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

type MountFamiliesResult =
  | { readonly ok: true; readonly families: readonly string[] }
  | { readonly ok: false; readonly fault: SurfaceFault };

export function familyTableOrFault(
  wikiRoot: string,
):
  | { readonly ok: true; readonly table: FamilyTable }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  let loaded: ReturnType<typeof readFamilyTable>;
  try {
    loaded = readFamilyTable(wikiRoot);
  } catch (error) {
    return {
      ok: false,
      fault: readErrorSurfaceFault(error, "Could not read family-table.json."),
    };
  }
  if (!loaded.ok) {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: `${loaded.path}: ${loaded.detail} Repair: create or fix family-table.json at the wiki root and run the command again.`,
      },
    };
  }
  return { ok: true, table: loaded.table };
}

function familiesForMount(
  wikiRoot: string,
  options: SectionAccessOptions,
): MountFamiliesResult {
  if (options.ingestion !== undefined) {
    return { ok: true, families: options.ingestion.families };
  }
  const loaded = familyTableOrFault(wikiRoot);
  if (!loaded.ok) return loaded;
  return {
    ok: true,
    families: loaded.table.families.map((entry) => entry.family),
  };
}

function refusingSurfaceFor(
  profile: SurfaceProfile,
  fault: SurfaceFault,
): NoteSurface {
  return {
    get profile(): SurfaceProfile {
      return profile;
    },
    list() {
      return asyncIterableFrom([{ kind: "refused", recordId: null, fault }]);
    },
    read() {
      return Promise.resolve({ kind: "refused", fault });
    },
    prepare() {
      return { kind: "refused", fault };
    },
    preflight() {
      return Promise.resolve({ kind: "refused", fault });
    },
    publish() {
      return Promise.resolve({ kind: "unconfirmed", repair: fault.repair });
    },
    landed() {
      return Promise.resolve(false);
    },
    removeSavedFile() {
      return Promise.resolve();
    },
    savedNameFor() {
      return null;
    },
  };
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
  const mountedFamilies = familiesForMount(wikiRoot, options);
  const baseSurface = options.noteSurface({
    wikiRoot,
    families: mountedFamilies.ok ? mountedFamilies.families : [],
  });
  const surface = mountedFamilies.ok
    ? baseSurface
    : refusingSurfaceFor(baseSurface.profile, mountedFamilies.fault);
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
  accessContextMap.set(access, {
    wikiRoot,
    store,
    mountFault: mountedFamilies.ok ? null : mountedFamilies.fault,
  });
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
  const outcome = resolveOptionalItemStore(
    context.store.cli,
    context.store.environment,
    context.wikiRoot,
    requirePresent,
  );
  if (outcome.kind === "refused") {
    return {
      kind: "refused",
      fault: { kind: "unavailable", repair: outcome.message },
    };
  }
  return outcome;
}
