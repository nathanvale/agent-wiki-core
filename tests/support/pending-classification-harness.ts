import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import type { BlockReplacement, SurfaceProfile } from "agent-wiki-core/notes";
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

export const pendingTestRecordId = "person_ada_example";
export const pendingTestSection = "Fixture blocks";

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

export function stepFaultFor(publication: PublicationProfile): string {
  return publication === "recoverable-steps" ? "after-block-0" : "after-write";
}

export type PendingClassificationHarness = {
  readonly publication: PublicationProfile;
  readonly stateHome: string;
  readonly wiki: string;
  readonly surface: ReturnType<typeof surfaceForSinglePerson>;
  readonly cli: ReturnType<typeof fixtureWiki>;
  readonly ledger: ReturnType<typeof createApprovedTextLedger>;
  readonly recordSurfaceApproved: () => Promise<void>;
  readonly assertInvariants: (options?: {
    readonly expectHandEditReported?: boolean;
  }) => Promise<readonly ReturnType<typeof readFamilyCheckFindings>[number][]>;
  readonly write: (options: {
    readonly commandIdentity: string;
    readonly operationId: string;
    readonly puts: readonly BlockReplacement[];
    readonly removeKeys?: readonly string[];
    readonly fields?: Readonly<Record<string, string>>;
  }) => ReturnType<typeof runSectionWrite>;
  readonly replacePendingRowJson: (
    baseBlocksJson: string,
    targetBlocksJson: string,
  ) => void;
};

export function createPendingClassificationHarness(
  publication: PublicationProfile,
): PendingClassificationHarness {
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  const surface = surfaceForSinglePerson(true, { publication });
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    noteSurface: () => surface,
    commandOwnedSections: [pendingTestSection],
  });
  const ledger = createApprovedTextLedger();

  async function recordSurfaceApproved(): Promise<void> {
    const read = await surface.read(pendingTestRecordId, pendingTestSection);
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;
    ledger.recordObserved(
      pendingTestRecordId,
      pendingTestSection,
      read.note.blocks,
    );
  }

  async function assertInvariants(options?: {
    readonly expectHandEditReported?: boolean;
  }) {
    const selection = storeSelectionIn(stateHome);
    ledger.assertAllKeptInStore(selection);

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
    const seenAdapterKeys = new Set<string>();
    for (const entry of sectionEntries) {
      if (entry.adapterKey === null) continue;
      expect(seenAdapterKeys.has(entry.adapterKey)).toBe(false);
      seenAdapterKeys.add(entry.adapterKey);
    }

    const latestByKey = new Map<string, (typeof sectionEntries)[number]>();
    for (const entry of sectionEntries) {
      const existing = latestByKey.get(entry.blockKey);
      if (existing === undefined || entry.version > existing.version) {
        latestByKey.set(entry.blockKey, entry);
      }
    }

    const liveRead = await surface.read(
      pendingTestRecordId,
      pendingTestSection,
    );
    expect(liveRead.kind).toBe("read");
    if (liveRead.kind !== "read") {
      throw new Error("Expected readable surface.");
    }
    const liveKeys = new Set(liveRead.note.blocks.map((block) => block.key));
    for (const entry of latestByKey.values()) {
      if (entry.state !== "left-note") continue;
      expect(entry.adapterKey).toBeNull();
      expect(liveKeys.has(entry.blockKey)).toBe(false);
    }

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind === "envelope" && checkRun.exitCode === 0).toBe(true);
    if (checkRun.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
    if (options?.expectHandEditReported === true) {
      expect(
        findings.some(
          (finding) =>
            finding.kind === "seal-broken" ||
            finding.kind === "pending-publication",
        ),
      ).toBe(true);
    }
    return findings;
  }

  function replacePendingRowJson(
    baseBlocksJson: string,
    targetBlocksJson: string,
  ): void {
    const selection = storeSelectionIn(stateHome);
    const db = new Database(selection.path);
    try {
      db.query(
        "UPDATE pending_publications SET base_blocks = ?, target_blocks = ? WHERE record_id = ? AND section = ?",
      ).run(
        baseBlocksJson,
        targetBlocksJson,
        pendingTestRecordId,
        pendingTestSection,
      );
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
    recordSurfaceApproved,
    assertInvariants,
    write: (options) => runSectionWrite(cli, wiki, options),
    replacePendingRowJson,
  };
}
