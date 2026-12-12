import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { sectionAccessFor, wikiCoreFor } from "agent-wiki-core/commands";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type { NoteSurfaceFactory, PrivacyLevel } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  fixedClock,
  writeArchetypeTable,
  writeLogRow,
} from "./support/highest-level.ts";
import { forwardSurface } from "./support/note-surface.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

function buildStrictestMemorySurface(wiki: string) {
  return memoryNoteSurface({
    wikiRoot: wiki,
    adapterKeys: true,
    profile: {
      surface: "strictest-memory",
      notes: "remote",
      publication: "atomic-file",
      folding: "available",
      highestLevel: "strictest",
      history: "store-only",
    },
    records: [
      {
        recordId: "person_ada",
        family: "person",
        location: { label: "Strictest / Ada Mercer", href: null },
        title: "Ada Mercer",
        headerFields: {
          record_id: "person_ada",
          family: "person",
          title: "Ada Mercer",
          summary: "Ada is a close collaborator.",
          created: "2026-01-01",
          tags: ["wiki"],
          archetypes: ["strictest-layer"],
        },
        sections: { Relationship: [] },
      },
    ],
  });
}

describe("spec M ticket 1: unchanged settle preserves note privacy level", () => {
  test("no-op chapter apply repair settling a pending publication passes noteLevel strictest to surface prepare", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    rmSync(join(wiki, "wiki"), { recursive: true, force: true });
    writeArchetypeTable(wiki);
    const baseSurface = buildStrictestMemorySurface(wiki);
    const preparedPrivacyLevels: PrivacyLevel[] = [];
    const trackedSurface = forwardSurface(baseSurface, {
      prepare(input) {
        preparedPrivacyLevels.push(input.privacy);
        return baseSurface.prepare(input);
      },
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => trackedSurface,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        highestLevel: "strictest",
        clock: () => new Date(fixedClock),
      },
    });

    const access = cli.sectionAccessFor(wiki);
    const initialRead = await readSection(access, "person_ada", "Relationship");
    expect(initialRead.kind).toBe("read");
    if (initialRead.kind !== "read") return;
    const prepared = publishSection(access, {
      base: initialRead.section,
      edit: [
        {
          kind: "put",
          block: {
            key: "2026-04 April",
            plain: "### 2026-04 April\nSeed pending publication.",
            appearance: { kind: "draft" },
          },
        },
      ],
      headerFields: [],
      fields: {},
      privacy: "strictest",
      commandIdentity: "fixture-wiki.chapter.apply",
    });
    expect(prepared.kind).toBe("ready");
    if (prepared.kind !== "ready") return;
    baseSurface.failNextPublishAt("after-write");
    const failedCommit = await prepared.publication.commit({
      operationId: "op-seed-pending-strictest",
      writtenAt: fixedClock,
    });
    expect(failedCommit.kind).toBe("unconfirmed");

    const pendingRead = await readSection(access, "person_ada", "Relationship");
    expect(pendingRead.kind).toBe("read");
    if (pendingRead.kind !== "read") return;
    expect(pendingRead.section.pending).not.toBeNull();

    preparedPrivacyLevels.length = 0;
    const repairRun = await cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--repair",
    ]);
    expect(repairRun.kind).toBe("envelope");
    if (repairRun.kind !== "envelope") return;
    expect(repairRun.exitCode, repairRun.envelope.message).toBe(0);
    expect(preparedPrivacyLevels).toEqual(["strictest"]);
  });
});

describe("spec M ticket 1: root-dependent noteSurface validation at mount and sectionAccessFor", () => {
  test("root-dependent NoteSurfaceFactory throwing on empty wikiRoot mounts at wikiCoreFor and validates on real wikiRoot", async () => {
    const { wiki: compatibleWiki, stateHome: compatibleState } =
      await writeRecordedBlocks([]);
    rmSync(join(compatibleWiki, "wiki"), { recursive: true, force: true });
    writeArchetypeTable(compatibleWiki);
    writeLogRow(compatibleWiki, "strictest", "Allowed on strictest wiki.");

    const { wiki: incompatibleWiki, stateHome: incompatibleState } =
      await writeRecordedBlocks([]);
    writeArchetypeTable(incompatibleWiki);

    const observedMountRoots: string[] = [];
    const rootDependentFactory: NoteSurfaceFactory = (mount) => {
      observedMountRoots.push(mount.wikiRoot);
      if (mount.wikiRoot === "") {
        throw new Error("wikiRoot is required to resolve surface profile");
      }
      if (mount.wikiRoot === incompatibleWiki) {
        return memoryNoteSurface({
          wikiRoot: mount.wikiRoot,
          profile: {
            surface: "normal-only-root",
            highestLevel: "normal",
          },
        });
      }
      return buildStrictestMemorySurface(mount.wikiRoot);
    };

    const relationship: RelationshipSettings = {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      highestLevel: "strictest",
      clock: () => new Date(fixedClock),
    };

    expect(() =>
      wikiCoreFor("test-wiki", {
        repoRoot: "",
        environment: {},
        noteSurface: rootDependentFactory,
        relationship,
      }),
    ).not.toThrow();

    observedMountRoots.length = 0;
    const access = sectionAccessFor(
      {
        repoRoot: "",
        environment: {},
        noteSurface: rootDependentFactory,
        relationship,
      },
      compatibleWiki,
    );
    expect(access.surface.profile.highestLevel).toBe("strictest");
    expect(observedMountRoots).toEqual([compatibleWiki]);

    observedMountRoots.length = 0;
    expect(() =>
      sectionAccessFor(
        {
          repoRoot: "",
          environment: {},
          noteSurface: rootDependentFactory,
          relationship,
        },
        incompatibleWiki,
      ),
    ).toThrow(/strictest.*normal.*Repair:/);
    expect(observedMountRoots).toEqual([incompatibleWiki]);

    const compatibleCli = fixtureWiki({
      environment: { XDG_STATE_HOME: compatibleState },
      ingestion: true,
      noteSurface: rootDependentFactory,
      relationship,
    });
    const planOk = await compatibleCli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      compatibleWiki,
      "--record",
      "person_ada",
    ]);
    expect(planOk.kind).toBe("envelope");
    if (planOk.kind !== "envelope") return;
    expect(planOk.exitCode, planOk.envelope.message).toBe(0);

    const incompatibleCli = fixtureWiki({
      environment: { XDG_STATE_HOME: incompatibleState },
      ingestion: true,
      noteSurface: rootDependentFactory,
      relationship,
    });
    const planFailed = await incompatibleCli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      incompatibleWiki,
      "--record",
      "person_ada",
    ]);
    expect(planFailed.kind).toBe("envelope");
    if (planFailed.kind !== "envelope") return;
    expect(planFailed.exitCode, planFailed.envelope.message).not.toBe(0);
  });
});
