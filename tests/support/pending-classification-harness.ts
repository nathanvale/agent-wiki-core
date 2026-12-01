import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { readSection } from "agent-wiki-core/notes";
import type {
  BlockKey,
  BlockReplacement,
  HeaderFieldWrite,
  SurfaceProfile,
} from "agent-wiki-core/notes";
import { readItemStore } from "../../src/shared/item-store/read.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { createApprovedTextLedger } from "./approved-text-ledger.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./ingestion-wiki.ts";
import {
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./seal-check.ts";
import { runSectionWrite } from "./section-write.ts";

export type PublicationProfile = SurfaceProfile["publication"];

export const publicationProfiles: readonly PublicationProfile[] = [
  "atomic-file",
  "recoverable-steps",
];

export const pendingTestRecordId = "person_ada_example";
export const pendingTestSection = "Fixture blocks";

export function draftBlock(key: string, body: string): BlockReplacement {
  return {
    key,
    plain: `### ${key}\n${body}`,
    appearance: { kind: "draft" },
  };
}

export function commandBlock(
  key: string,
  body: string,
  today: string,
): BlockReplacement {
  return {
    key,
    plain: `### ${key}\n${body}`,
    appearance: { kind: "command", writtenOn: today },
  };
}

export function approvedBlock(key: string, body: string): BlockReplacement {
  return {
    key,
    plain: `### ${key}\n${body}`,
    appearance: { kind: "approved", folded: true },
  };
}

export function blockWithAppearance(
  key: string,
  body: string,
  kind: "draft" | "approved" | "command",
  today: string,
): BlockReplacement {
  if (kind === "approved") return approvedBlock(key, body);
  if (kind === "draft") return draftBlock(key, body);
  return commandBlock(key, body, today);
}

function stripLegacyBaseEntry(raw: unknown): Record<string, unknown> {
  const map =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? new Map<string, unknown>(Object.entries(raw))
      : new Map<string, unknown>();
  return {
    key: map.get("key") ?? "",
    seal: map.get("seal") ?? null,
    titleNote: map.get("titleNote") ?? null,
  };
}

function stripLegacyTargetEntry(raw: unknown): Record<string, unknown> {
  const map =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? new Map<string, unknown>(Object.entries(raw))
      : new Map<string, unknown>();
  if (map.get("kind") === "keep") {
    return {
      kind: "keep",
      key: map.get("key") ?? "",
      seal: map.get("seal") ?? null,
      titleNote: map.get("titleNote") ?? null,
    };
  }
  return {
    kind: "put",
    key: map.get("key") ?? "",
    seal: map.get("seal") ?? "",
    titleNote: map.get("titleNote") ?? null,
    fields: map.get("fields") ?? "",
    appearance: map.get("appearance") ?? { kind: "command", writtenOn: "" },
    plainText: map.get("plainText") ?? null,
  };
}

function toLegacyTargetArrayJson(rawTargetJson: string): string {
  const parsed: unknown = JSON.parse(rawTargetJson);
  const rawBlocks = Array.isArray(parsed)
    ? parsed
    : typeof parsed === "object" && parsed !== null
      ? (new Map<string, unknown>(Object.entries(parsed)).get("blocks") ?? [])
      : [];
  const list = Array.isArray(rawBlocks) ? rawBlocks : [];
  return JSON.stringify(list.map(stripLegacyTargetEntry));
}

function toLegacyBaseArrayJson(rawBaseJson: string): string {
  const parsed: unknown = JSON.parse(rawBaseJson);
  const list = Array.isArray(parsed) ? parsed : [];
  return JSON.stringify(list.map(stripLegacyBaseEntry));
}

export type HarnessWriteOptions = {
  readonly commandIdentity: string;
  readonly operationId: string;
  readonly puts: readonly BlockReplacement[];
  readonly removeKeys?: readonly string[];
  readonly fields?: Readonly<Record<string, string>>;
  readonly headerFields?: readonly HeaderFieldWrite[];
  readonly putOrder?: "in-place" | "after-keeps";
};

export type PendingClassificationHarness = {
  readonly publication: PublicationProfile;
  readonly stateHome: string;
  readonly wiki: string;
  readonly surface: ReturnType<typeof surfaceForSinglePerson>;
  readonly cli: ReturnType<typeof fixtureWiki>;
  readonly ledger: ReturnType<typeof createApprovedTextLedger>;
  readonly recordApprovedInputs: (puts: readonly BlockReplacement[]) => void;
  readonly expectedApprovedCount: () => number;
  readonly expectedApprovedKeys: () => readonly BlockKey[];
  readonly assertInvariants: (options?: {
    readonly expectHandEditReported?: boolean;
  }) => Promise<readonly ReturnType<typeof readFamilyCheckFindings>[number][]>;
  readonly write: (
    options: HarnessWriteOptions,
  ) => ReturnType<typeof runSectionWrite>;
  readonly reorderFirstTwoBlocks: () => Promise<boolean>;
  readonly convertPendingRowTo69788c8: () => boolean;
};

function indexLatestEntries(
  sectionEntries: readonly {
    readonly blockKey: string;
    readonly version: number;
    readonly state: "in-note" | "left-note";
    readonly adapterKey: string | null;
  }[],
) {
  const seenAdapterKeys = new Set<string>();
  const latestByKey = new Map<string, (typeof sectionEntries)[number]>();
  for (const entry of sectionEntries) {
    if (entry.adapterKey !== null) {
      if (seenAdapterKeys.has(entry.adapterKey)) {
        throw new Error(
          `Duplicate adapterKey "${entry.adapterKey}" across block entries.`,
        );
      }
      seenAdapterKeys.add(entry.adapterKey);
    }
    const existing = latestByKey.get(entry.blockKey);
    if (existing === undefined || entry.version > existing.version) {
      latestByKey.set(entry.blockKey, entry);
    }
  }
  return latestByKey;
}

type SectionEntryRow = {
  readonly blockKey: string;
  readonly version: number;
  readonly state: "in-note" | "left-note";
  readonly adapterKey: string | null;
};

function assertLeftNoteEntriesNotLive(
  liveKeys: ReadonlySet<string>,
  liveAdapterKeys: ReadonlySet<string>,
  sectionEntries: readonly SectionEntryRow[],
  latestByKey: ReadonlyMap<string, SectionEntryRow>,
  sectionLeftNote: readonly { readonly key: string }[],
): void {
  for (const entry of latestByKey.values()) {
    if (entry.state !== "left-note") continue;
    if (entry.adapterKey !== null) {
      throw new Error(
        `left-note entry "${entry.blockKey}" retained adapterKey "${entry.adapterKey}".`,
      );
    }
    if (liveKeys.has(entry.blockKey)) {
      throw new Error(
        `Live block "${entry.blockKey}" is marked left-note in the store.`,
      );
    }
  }
  for (const leftEntry of sectionLeftNote) {
    if (liveKeys.has(leftEntry.key)) {
      throw new Error(
        `Live block "${leftEntry.key}" appears in SectionRead.leftNote.`,
      );
    }
  }
  for (const entry of sectionEntries) {
    if (
      entry.state === "left-note" &&
      entry.adapterKey !== null &&
      liveAdapterKeys.has(entry.adapterKey)
    ) {
      throw new Error(
        `Live adapterKey "${entry.adapterKey}" is attached to left-note entry "${entry.blockKey}".`,
      );
    }
  }
}

function assertLiveSectionInvariants(
  section: Extract<
    Awaited<ReturnType<typeof readSection>>,
    { readonly kind: "read" }
  >["section"],
  sectionEntries: readonly SectionEntryRow[],
  latestByKey: ReadonlyMap<string, SectionEntryRow>,
): void {
  const liveBlocks = section.note.blocks;
  const liveKeys = new Set(liveBlocks.map((block) => block.key));
  const liveAdapterKeys = new Set<string>();
  for (const block of liveBlocks) {
    if (block.adapterKey !== null) liveAdapterKeys.add(block.adapterKey);
  }
  assertLeftNoteEntriesNotLive(
    liveKeys,
    liveAdapterKeys,
    sectionEntries,
    latestByKey,
    section.leftNote,
  );
  if (section.pending !== null) return;
  for (const block of liveBlocks) {
    const byAdapter =
      block.adapterKey === null
        ? undefined
        : [...latestByKey.values()].find(
            (entry) => entry.adapterKey === block.adapterKey,
          );
    const owningEntry = byAdapter ?? latestByKey.get(block.key);
    if (owningEntry !== undefined && owningEntry.state !== "in-note") {
      throw new Error(
        `Live block "${block.key}" has stored entry "${owningEntry.blockKey}" in state "${owningEntry.state}" instead of "in-note".`,
      );
    }
  }
}

export function createPendingClassificationHarness(
  publication: PublicationProfile,
  sharedWiki?: string,
): PendingClassificationHarness {
  const stateHome = newStateHome();
  const wiki = sharedWiki ?? ingestionWiki();
  const surface = surfaceForSinglePerson(true, { publication });
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    noteSurface: () => surface,
    commandOwnedSections: [pendingTestSection],
  });
  const ledger = createApprovedTextLedger();
  const expectedSeen = new Set<string>();
  const expectedKeys = new Set<BlockKey>();

  function recordApprovedInputs(puts: readonly BlockReplacement[]): void {
    for (const put of puts) {
      if (put.appearance.kind !== "approved") continue;
      const dedupeKey = `${put.key}\0${put.plain}`;
      if (!expectedSeen.has(dedupeKey)) {
        expectedSeen.add(dedupeKey);
        expectedKeys.add(put.key);
      }
      ledger.recordApproved({
        recordId: pendingTestRecordId,
        section: pendingTestSection,
        blockKey: put.key,
        plainText: put.plain,
      });
    }
  }

  async function assertInvariants(options?: {
    readonly expectHandEditReported?: boolean;
  }) {
    const selection = storeSelectionIn(stateHome);
    ledger.assertAllKeptInStore(selection, {
      count: expectedSeen.size,
      keys: [...expectedKeys],
    });

    const store = readItemStore(selection);
    expect(store.kind).toBe("ok");
    if (store.kind !== "ok") {
      throw new Error("Expected readable item store.");
    }
    const sectionEntries = store.value.blockEntries.filter(
      (entry) =>
        entry.recordId === pendingTestRecordId &&
        entry.section === pendingTestSection,
    );
    const latestByKey = indexLatestEntries(sectionEntries);
    const sectionRead = await readSection(
      cli.sectionAccessFor(wiki),
      pendingTestRecordId,
      pendingTestSection,
    );
    expect(sectionRead.kind).toBe("read");
    if (sectionRead.kind !== "read") {
      throw new Error("Expected readable section.");
    }
    assertLiveSectionInvariants(
      sectionRead.section,
      sectionEntries,
      latestByKey,
    );

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind === "envelope" && checkRun.exitCode === 0).toBe(true);
    if (checkRun.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
    if (options?.expectHandEditReported === true) {
      const hasReport = findings.some(
        (finding) =>
          finding.kind === "seal-broken" ||
          finding.kind === "pending-publication",
      );
      if (!hasReport) {
        throw new Error(
          "Expected hand edit to be reported by family check as seal-broken or pending-publication.",
        );
      }
    }
    return findings;
  }

  async function reorderFirstTwoBlocks(): Promise<boolean> {
    const read = await surface.read(pendingTestRecordId, pendingTestSection);
    if (read.kind !== "read" || read.note.blocks.length < 2) return false;
    const first = read.note.blocks[0];
    if (first === undefined) return false;
    surface.deleteBlock(pendingTestRecordId, pendingTestSection, first.key);
    surface.addBlock(pendingTestRecordId, pendingTestSection, {
      key: first.key,
      plain: first.plain,
      appearance: first.appearance,
      adapterKey: first.adapterKey,
    });
    return true;
  }

  function convertPendingRowTo69788c8(): boolean {
    const selection = storeSelectionIn(stateHome);
    const db = new Database(selection.path);
    try {
      const row = db
        .query<
          { readonly base_blocks: string; readonly target_blocks: string },
          [string, string]
        >(
          "SELECT base_blocks, target_blocks FROM pending_publications WHERE record_id = ? AND section = ?",
        )
        .get(pendingTestRecordId, pendingTestSection);
      if (row === null) return false;
      db.query(
        "UPDATE pending_publications SET base_blocks = ?, target_blocks = ? WHERE record_id = ? AND section = ?",
      ).run(
        toLegacyBaseArrayJson(row.base_blocks),
        toLegacyTargetArrayJson(row.target_blocks),
        pendingTestRecordId,
        pendingTestSection,
      );
      return true;
    } finally {
      db.close();
    }
  }

  return {
    publication,
    stateHome,
    wiki,
    surface,
    cli,
    ledger,
    recordApprovedInputs,
    expectedApprovedCount: () => expectedSeen.size,
    expectedApprovedKeys: () => [...expectedKeys],
    assertInvariants,
    write: (options) => runSectionWrite(cli, wiki, options),
    reorderFirstTwoBlocks,
    convertPendingRowTo69788c8,
  };
}
