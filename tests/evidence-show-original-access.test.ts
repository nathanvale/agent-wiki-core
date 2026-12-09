import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  IngestionDeclarations,
  OriginalAccess,
  OriginalResolver,
} from "agent-wiki-core/ingestion";
import { opaqueCode } from "agent-wiki-core/ingestion";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { PrivacyLevel } from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
} from "./support/chapter-plan.ts";
import {
  captureProcessRun,
  consumerEnvForEvidenceShow,
  evidenceShowConsumerCliPath,
  seedEvidenceShowWiki,
} from "./support/evidence-show.ts";
import { writeArchetypeTable } from "./support/highest-level.ts";
import { firstStoreId } from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import {
  captureInProcessRun,
  collectZeroLeakText,
  linkRefA,
} from "./support/link-guard.ts";
import {
  blockPutArgv,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";
import { setAdaArchetype } from "./support/withheld-rows.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const realProcessTimeout = testTimeoutForCommands(3);
const originalFixtureSentinel = "FIXTURE_ORIGINAL_SECRET_CEDAR_409";

function schemedLocator(source: string, rawId: string): string {
  const encoded = opaqueCode(new TextEncoder().encode(rawId));
  if (!encoded.ok) throw new Error(`Failed to encode locator for ${rawId}.`);
  return `${source}:v1.${encoded.code}`;
}

const schemedSources: IngestionDeclarations["sources"] = {
  chat: {
    channels: ["direct", "group"],
    countName: { one: "text", many: "texts" },
    locator: { identity: "source-id", versions: [1] },
  },
  mail: { channels: ["inbox"], countName: { one: "email", many: "emails" } },
  reflection: { channels: [] },
};

const chatAdaOpen = schemedLocator("chat", "ada-open-1");
const chatAdaRetracted = schemedLocator("chat", "ada-retracted-1");
const chatOther = schemedLocator("chat", "other-record-1");
const chatAbsent = schemedLocator("chat", "ada-absent-1");
const mailUnschemed = "mail:ada-unschemed-1";

function strictestRecordSeed(
  recordId: string,
  title: string,
  archetype: string,
) {
  return {
    recordId,
    family: "person",
    location: { label: `Strictest / ${title}`, href: null },
    title,
    headerFields: {
      record_id: recordId,
      family: "person",
      title,
      summary: "Collaborator.",
      created: "2026-01-01",
      tags: ["wiki"],
      archetypes: [archetype],
    },
    sections: { Relationship: [] },
  };
}

async function seedSchemedItems(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
): Promise<void> {
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-04-01T00:00:00Z", through: "2026-04-20T00:00:00Z" },
    records: ["person_ada", "person_other"],
    items: [
      {
        id: "ada-open-1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: chatAdaOpen,
        occurred: "2026-04-10T10:00:00Z",
      },
      {
        id: "ada-retracted-1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: chatAdaRetracted,
        occurred: "2026-04-11T10:00:00Z",
      },
      {
        id: "other-record-1",
        kind: "interaction",
        record: "person_other",
        channel: "direct",
        locator: chatOther,
        occurred: "2026-04-12T10:00:00Z",
      },
    ],
  });
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-04-20T00:00:00Z", through: "2026-05-01T00:00:00Z" },
    records: ["person_ada"],
    items: [],
    retractions: [{ id: "ada-retracted-1", retracted: "2026-04-21T10:00:00Z" }],
  });
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "mail",
    window: { from: "2026-04-01T00:00:00Z", through: "2026-05-01T00:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id: "ada-mail-1",
        kind: "interaction",
        record: "person_ada",
        channel: "inbox",
        locator: mailUnschemed,
        occurred: "2026-04-14T10:00:00Z",
      },
    ],
  });
}

async function seedSchemedWiki(options: {
  readonly noteLevel: PrivacyLevel;
  readonly stateHome?: string;
}) {
  const aprilPlain = [
    "### 2026-04 April · Original access check",
    "",
    "1 Apr to 30 Apr 2026 · 1 text, 1 email · no gaps · approved by Ada",
    "",
    "- Observed: Schemed and unschemed items alongside a link.",
  ].join("\n");
  const fields = chapterFields({
    window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
    counted: "1 text, 1 email",
    writtenEpisodes: "2",
    claimEvidence: `1: ${chatAdaOpen}, ${mailUnschemed}, ${chatAdaRetracted}, ${chatOther}, ${chatAbsent}, link ${linkRefA}`,
    approved: "2026-05-01 by Ada",
  }).replace("; approved", "; links 1; approved");

  if (options.noteLevel === "strictest") {
    const wiki = testFolder("evidence-show-strictest-");
    const stateHome = options.stateHome ?? testFolder("evidence-show-state-");
    writeFileSync(
      join(wiki, "item-store-id.json"),
      JSON.stringify({ version: 1, storeId: firstStoreId }),
      "utf8",
    );
    writeArchetypeTable(wiki);
    const surface = memoryNoteSurface({
      wikiRoot: wiki,
      adapterKeys: true,
      profile: {
        surface: "strictest-memory",
        notes: "remote",
        publication: "recoverable-steps",
        folding: "available",
        highestLevel: "strictest",
        history: "store-only",
      },
      records: [
        strictestRecordSeed("person_ada", "Ada Mercer", "strictest-layer"),
        strictestRecordSeed("person_other", "Other Person", "normal-layer"),
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: schemedSources,
      noteSurface: () => surface,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        highestLevel: "strictest",
        clock: () => new Date(fixedClock),
      },
    });
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "2026-04 April",
        plain: aprilPlain,
        appearance: "approved",
        fields,
      }),
    );
    if (put.kind !== "envelope" || put.exitCode !== 0) {
      throw new Error("Failed to seed strictest chapter block.");
    }
    await seedSchemedItems(cli, wiki);
    return { wiki, stateHome, cli };
  }

  const base = await writeRecordedBlocks([
    {
      key: "2026-04 April",
      plain: aprilPlain,
      appearance: "approved",
      fields,
    },
  ]);
  const stateHome = options.stateHome ?? base.stateHome;
  writeArchetypeTable(base.wiki);
  setAdaArchetype(
    base.wiki,
    options.noteLevel === "high" ? "high-layer" : "normal-layer",
  );
  writeFileSync(
    join(base.wiki, "wiki/people/other-person.md"),
    relationshipPersonNote({ recordId: "person_other" }),
    "utf8",
  );
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: schemedSources,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
      linkGuard: () => Promise.resolve("shown-to-owner"),
    },
  });
  await seedSchemedItems(cli, base.wiki);
  return { wiki: base.wiki, stateHome, cli };
}

async function queryEntry(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  reference: string,
): Promise<Readonly<Record<string, unknown>>> {
  const run = await cli.inProcess([
    "evidence",
    "show",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--reference",
    reference,
  ]);
  if (run.kind !== "envelope" || run.exitCode !== 0) {
    throw new Error(`evidence show failed for ${reference}.`);
  }
  const data = readObject(run.envelope.result.data, "data", (r) => r);
  return readObject(data["entry"], "entry", (r) => r);
}

describe("spec R ticket 3: original access on evidence show", () => {
  test("computes original open on normal and high notes for schemed held items, none for unschemed and not-held items, and omits original on link entries", async () => {
    const normalSeed = await seedSchemedWiki({ noteLevel: "normal" });
    const highSeed = await seedSchemedWiki({ noteLevel: "high" });
    const expectedOpen: OriginalAccess = "open";
    const expectedNone: OriginalAccess = "none";

    const normalOpen = await queryEntry(
      normalSeed.cli,
      normalSeed.wiki,
      chatAdaOpen,
    );
    expect(normalOpen["kind"]).toBe("locator");
    expect(normalOpen["original"]).toBe(expectedOpen);

    const highOpen = await queryEntry(highSeed.cli, highSeed.wiki, chatAdaOpen);
    expect(highOpen["kind"]).toBe("locator");
    expect(highOpen["original"]).toBe(expectedOpen);

    const unschemed = await queryEntry(
      normalSeed.cli,
      normalSeed.wiki,
      mailUnschemed,
    );
    expect(unschemed["kind"]).toBe("locator");
    expect(unschemed["original"]).toBe(expectedNone);

    for (const missingRef of [chatAdaRetracted, chatOther, chatAbsent]) {
      const entry = await queryEntry(
        normalSeed.cli,
        normalSeed.wiki,
        missingRef,
      );
      expect(entry["kind"]).toBe("not-held");
      expect(entry["original"]).toBe(expectedNone);
    }

    const releasedLink = await queryEntry(
      normalSeed.cli,
      normalSeed.wiki,
      `link ${linkRefA}`,
    );
    expect(releasedLink["kind"]).toBe("link");
    expect(Object.hasOwn(releasedLink, "original")).toBe(false);
  });

  test("computes original ask-owner on strictest notes for schemed held items and none for unschemed, retracted, other-record, and absent items, while omitting original on unavailable links", async () => {
    const strictestSeed = await seedSchemedWiki({ noteLevel: "strictest" });
    const expectedAskOwner: OriginalAccess = "ask-owner";
    const expectedNone: OriginalAccess = "none";

    const claimRun = await strictestSeed.cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      strictestSeed.wiki,
      "--record",
      "person_ada",
      "--reference",
      "claim 2026-04 1",
    ]);
    expect(claimRun.kind).toBe("envelope");
    if (claimRun.kind !== "envelope") return;
    expect(claimRun.exitCode, claimRun.envelope.message).toBe(0);
    const data = readObject(claimRun.envelope.result.data, "data", (r) => r);
    expect(data["draftLevel"]).toBe("strictest");
    const claim = readObject(data["claim"], "claim", (r) => r);
    const entries = readRecordsArray(claim["entries"], "entries");
    expect(entries).toHaveLength(6);

    expect(entries[0]?.["kind"]).toBe("locator");
    expect(entries[0]?.["original"]).toBe(expectedAskOwner);
    expect(entries[1]?.["kind"]).toBe("locator");
    expect(entries[1]?.["original"]).toBe(expectedNone);
    expect(entries[2]?.["kind"]).toBe("not-held");
    expect(entries[2]?.["original"]).toBe(expectedNone);
    expect(entries[3]?.["kind"]).toBe("not-held");
    expect(entries[3]?.["original"]).toBe(expectedNone);
    expect(entries[4]?.["kind"]).toBe("not-held");
    expect(entries[4]?.["original"]).toBe(expectedNone);
    expect(entries[5]?.["kind"]).toBe("link-unavailable");
    expect(Object.hasOwn(entries[5] ?? {}, "original")).toBe(false);
  });

  test(
    "renders original access in plain output across real CLI subprocess and in-process plain seam",
    async () => {
      const normalSeed = await seedSchemedWiki({ noteLevel: "normal" });
      const strictestSeed = await seedSchemedWiki({ noteLevel: "strictest" });
      const claimArgs = (wiki: string) => [
        "evidence",
        "show",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--reference",
        "claim 2026-04 1",
      ];

      const normalPlain = await captureProcessRun(
        normalSeed.cli,
        claimArgs(normalSeed.wiki),
      );
      expect(normalPlain.exitCode).toBe(0);
      expect(normalPlain.stdout).toContain(
        `${chatAdaOpen} (2026-04-10 · chat · direct · interaction · original: open)`,
      );
      expect(normalPlain.stdout).toContain(
        `${mailUnschemed} (2026-04-14 · mail · inbox · interaction · original: none)`,
      );
      expect(normalPlain.stdout).toContain(
        `${chatAdaRetracted} (not held: locator · original: none)`,
      );

      const strictestPlain = await captureProcessRun(
        strictestSeed.cli,
        claimArgs(strictestSeed.wiki),
      );
      expect(strictestPlain.exitCode).toBe(0);
      expect(strictestPlain.stdout).toContain(
        `${chatAdaOpen} (2026-04-10 · chat · direct · interaction · original: ask-owner)`,
      );
      expect(strictestPlain.stdout).toContain(
        `${mailUnschemed} (2026-04-14 · mail · inbox · interaction · original: none)`,
      );
      expect(strictestPlain.stdout).toContain(
        `${chatAdaRetracted} (not held: locator · original: none)`,
      );

      const seeded = await seedEvidenceShowWiki();
      const env = consumerEnvForEvidenceShow(seeded.stateHome);
      const realJson = spawnCliJson(
        evidenceShowConsumerCliPath,
        claimArgs(seeded.wiki),
        { extraEnv: env },
      );
      expect(realJson.exitCode).toBe(0);
      const envelope = parseJsonRecord(realJson.stdout, "realJson");
      const result = readObject(envelope["result"], "result", (r) => r);
      const data = readObject(result["data"], "data", (r) => r);
      const claim = readObject(data["claim"], "claim", (r) => r);
      const entries = readRecordsArray(claim["entries"], "entries");
      expect(entries[0]?.["original"]).toBe("none");
      expect(entries[1]?.["original"]).toBe("none");

      const realPlain = spawnCliPlain(
        evidenceShowConsumerCliPath,
        claimArgs(seeded.wiki),
        { extraEnv: env },
      );
      expect(realPlain.exitCode).toBe(0);
      expect(realPlain.stdout).toContain(
        "chat:ada-april (2026-04-12 · chat · direct · interaction · original: none)",
      );
      expect(realPlain.stdout).toContain(
        "chat:missing-item (not held: locator · original: none)",
      );
    },
    realProcessTimeout,
  );

  test("never invokes any original resolver and leaks zero fixture original text across stdout, stderr, JSON envelope, and XDG_STATE_HOME", async () => {
    const isolatedState = testFolder("evidence-show-zero-leak-state-");
    let resolverCalls = 0;
    const unusedResolver: OriginalResolver = () => {
      resolverCalls += 1;
      return Promise.resolve({
        status: "found",
        text: originalFixtureSentinel,
      });
    };
    try {
      const seeded = await seedSchemedWiki({
        noteLevel: "strictest",
        stateHome: isolatedState,
      });
      try {
        const args = [
          "evidence",
          "show",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
        ];
        const jsonCapture = await captureInProcessRun(seeded.cli, args);
        const plainCapture = await captureProcessRun(seeded.cli, args);
        expect(jsonCapture.outcome.kind).toBe("envelope");
        expect(plainCapture.exitCode).toBe(0);
        expect(typeof unusedResolver).toBe("function");
        expect(resolverCalls).toBe(0);
        const combined = [
          collectZeroLeakText([jsonCapture], isolatedState),
          plainCapture.stdout,
          plainCapture.stderr,
        ].join("\n");
        expect(combined).not.toContain(originalFixtureSentinel);
      } finally {
        rmSync(seeded.wiki, { recursive: true, force: true });
      }
    } finally {
      rmSync(isolatedState, { recursive: true, force: true });
    }
  });
});
