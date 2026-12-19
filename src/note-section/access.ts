import type { WikiCalendar } from "../shared/calendar/rules.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import {
  resolveOptionalItemStore,
  resolveRequiredItemStore,
} from "../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  asyncIterableFrom,
  familyTableOrFault,
} from "../shared/note-surface.ts";
import {
  createBrandedSectionAccess,
  privacyLevelExceeds,
} from "../note-surface/rules.ts";
import type {
  NoteSurface,
  NoteSurfaceFactory,
  PrivacyLevel,
  SectionAccess,
  SectionHeading,
  SurfaceFault,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const stateReportSuffix = ".state.report";

type SectionAccessOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly calendar: WikiCalendar;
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
  readonly relationshipHighestLevel?: PrivacyLevel;
};

export function assertRelationshipHighestLevel(
  highestLevel: PrivacyLevel,
  profile: Pick<SurfaceProfile, "surface" | "highestLevel">,
): void {
  if (privacyLevelExceeds(highestLevel, profile.highestLevel)) {
    throw new Error(
      refusalLine({
        problem: `Invalid relationship settings: relationship.highestLevel "${highestLevel}" exceeds surface "${profile.surface}" highestLevel "${profile.highestLevel}".`,
        repair: `lower relationship.highestLevel to "${profile.highestLevel}" or below, or mount a note surface whose SurfaceProfile.highestLevel is at least "${highestLevel}".`,
      }),
    );
  }
}

type SectionStoreConfig = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly calendar: WikiCalendar;
};

type SectionAccessContext = {
  readonly wikiRoot: string;
  readonly store: SectionStoreConfig | null;
  readonly mountFault: SurfaceFault | null;
};

type ResolvedOptionalSectionStore =
  | { readonly kind: "store"; readonly selection: ItemStoreSelection }
  | { readonly kind: "none" }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

type ResolvedRequiredSectionStore =
  | {
      readonly kind: "store";
      readonly selection: ItemStoreSelection;
      readonly calendar: WikiCalendar;
    }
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
  const timeZone =
    options.calendar.kind === "declared"
      ? options.calendar.timeZone
      : undefined;
  const baseSurface = options.noteSurface({
    wikiRoot,
    families: mountedFamilies.ok ? mountedFamilies.families : [],
    ...(timeZone === undefined ? {} : { timeZone }),
  });
  if (options.relationshipHighestLevel !== undefined) {
    assertRelationshipHighestLevel(
      options.relationshipHighestLevel,
      baseSurface.profile,
    );
  }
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
          ...(options.suite === undefined ? {} : { suite: options.suite }),
          calendar: options.calendar,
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

function sectionStoreTarget(store: SectionStoreConfig, wikiRoot: string) {
  return {
    cli: store.cli,
    environment: store.environment,
    wikiRoot,
    ...(store.suite === undefined ? {} : { suite: store.suite }),
  };
}

export function resolveOptionalSectionStore(
  context: SectionAccessContext,
): ResolvedOptionalSectionStore {
  if (context.store === null) return { kind: "none" };
  const outcome = resolveOptionalItemStore(
    sectionStoreTarget(context.store, context.wikiRoot),
  );
  if (outcome.kind === "refused") {
    return {
      kind: "refused",
      fault: { kind: "unavailable", repair: outcome.message },
    };
  }
  return outcome;
}

export function resolveRequiredSectionStore(
  context: SectionAccessContext,
): ResolvedRequiredSectionStore {
  if (context.store === null) {
    return {
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair:
          "Enable ingestion on WikiCoreOptions before writing sealed section blocks.",
      },
    };
  }
  const outcome = resolveRequiredItemStore(
    sectionStoreTarget(context.store, context.wikiRoot),
  );
  if (outcome.kind === "refused") {
    return {
      kind: "refused",
      fault: { kind: "unavailable", repair: outcome.message },
    };
  }
  return {
    kind: "store",
    selection: outcome.selection,
    calendar: context.store.calendar,
  };
}
