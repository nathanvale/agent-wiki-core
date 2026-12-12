import { describe, expect, test } from "bun:test";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import {
  createFixtureOriginalResolver,
  readOpaqueV1Identity,
} from "../examples/ingestion/fixture-resolver.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
} from "./support/chapter-plan.ts";
import {
  chatAdaOpen,
  chatAdaRetracted,
  mailUnschemed,
  schemedLocator,
  schemedSources,
  seedSchemedWiki,
} from "./support/evidence-show-original-access.ts";
import {
  captureProcessRun,
  consumerEnvForEvidenceShow,
  evidenceShowConsumerCliPath,
  seedEvidenceShowWiki,
} from "./support/evidence-show.ts";
import { writeArchetypeTable } from "./support/highest-level.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { captureInProcessRun } from "./support/link-guard.ts";
import {
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  root,
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";
import { setAdaArchetype } from "./support/withheld-rows.ts";

const realProcessTimeout = testTimeoutForCommands(3);
const fixedClock = "2026-05-15T12:00:00Z";
const chatFixturePath = join(root, "examples/ingestion/chat-fixture.json");
const chatFixturePattern =
  /^chat:thread\/v([1-9][0-9]*)\.([a-z][a-z0-9]{0,199})$/;
const chatFixtureIds = ["chat-global-0001", "chat-global-0002"] as const;

function collectFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...collectFilesRecursive(fullPath));
    } else if (stat.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

function claimArgsFor(wiki: string): readonly string[] {
  return [
    "evidence",
    "show",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--reference",
    "claim 2026-04 1",
  ];
}

async function seedChatFixtureWiki(
  stateHome: string,
  locators: readonly [string, string],
) {
  const [firstLocator, secondLocator] = locators;
  const aprilPlain = [
    "### 2026-04 April · Chat fixture zero-leak check",
    "",
    "1 Apr to 30 Apr 2026 · 2 texts · no gaps · approved by Ada",
    "",
    "- Observed: Two schemed chat items from the real fixture.",
  ].join("\n");
  const fields = chapterFields({
    window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
    counted: "2 texts",
    writtenEpisodes: "2",
    claimEvidence: `1: ${firstLocator}, ${secondLocator}`,
    approved: "2026-05-01 by Ada",
  });
  const base = await writeRecordedBlocks([
    {
      key: "2026-04 April",
      plain: aprilPlain,
      appearance: "approved",
      fields,
    },
  ]);
  writeArchetypeTable(base.wiki);
  setAdaArchetype(base.wiki, "normal-layer");
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: schemedSources,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
  await pushBatchInProcess(cli, base.wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-04-01T00:00:00Z", through: "2026-05-01T00:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id: chatFixtureIds[0],
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: firstLocator,
        occurred: "2026-04-10T10:00:00Z",
      },
      {
        id: chatFixtureIds[1],
        kind: "interaction",
        record: "person_ada",
        channel: "group",
        locator: secondLocator,
        occurred: "2026-04-11T10:00:00Z",
      },
    ],
  });
  return { wiki: base.wiki, cli };
}

describe("spec R ticket 3: spawned CLI and zero-leak proofs", () => {
  test(
    "reports original open and none in real spawned CLI subprocess JSON and plain output with FIXTURE_WIKI_LOCATOR_SCHEME=1",
    async () => {
      const normalSeed = await seedSchemedWiki({ noteLevel: "normal" });
      const env = {
        ...consumerEnvForEvidenceShow(normalSeed.stateHome),
        FIXTURE_WIKI_LOCATOR_SCHEME: "1",
      };

      const realJson = spawnCliJson(
        evidenceShowConsumerCliPath,
        claimArgsFor(normalSeed.wiki),
        { extraEnv: env },
      );
      expect(realJson.exitCode, `${realJson.stderr}${realJson.stdout}`).toBe(0);
      const envelope = parseJsonRecord(realJson.stdout, "realJsonOpen");
      const result = readObject(envelope["result"], "result", (r) => r);
      const data = readObject(result["data"], "data", (r) => r);
      const claim = readObject(data["claim"], "claim", (r) => r);
      const entries = readRecordsArray(claim["entries"], "entries");
      expect(entries[0]?.["kind"]).toBe("locator");
      expect(entries[0]?.["original"]).toBe("open");
      expect(entries[1]?.["kind"]).toBe("locator");
      expect(entries[1]?.["original"]).toBe("none");
      expect(entries[2]?.["kind"]).toBe("not-held");
      expect(entries[2]?.["original"]).toBe("none");

      const realPlain = spawnCliPlain(
        evidenceShowConsumerCliPath,
        claimArgsFor(normalSeed.wiki),
        { extraEnv: env },
      );
      expect(realPlain.exitCode, realPlain.stderr).toBe(0);
      expect(realPlain.stdout).toContain(
        `${chatAdaOpen} (2026-04-10 · chat · direct · interaction · original: open)`,
      );
      expect(realPlain.stdout).toContain(
        `${mailUnschemed} (2026-04-14 · mail · inbox · interaction · original: none)`,
      );
      expect(realPlain.stdout).toContain(
        `${chatAdaRetracted} (not held: locator · original: none)`,
      );
    },
    realProcessTimeout,
  );

  test(
    "reports original none in real spawned CLI subprocess JSON and plain output without locator scheme",
    async () => {
      const seeded = await seedEvidenceShowWiki();
      const env = consumerEnvForEvidenceShow(seeded.stateHome);

      const realJson = spawnCliJson(
        evidenceShowConsumerCliPath,
        claimArgsFor(seeded.wiki),
        { extraEnv: env },
      );
      expect(realJson.exitCode, `${realJson.stderr}${realJson.stdout}`).toBe(0);
      const envelope = parseJsonRecord(realJson.stdout, "realJsonNone");
      const result = readObject(envelope["result"], "result", (r) => r);
      const data = readObject(result["data"], "data", (r) => r);
      const claim = readObject(data["claim"], "claim", (r) => r);
      const entries = readRecordsArray(claim["entries"], "entries");
      expect(entries[0]?.["kind"]).toBe("locator");
      expect(entries[0]?.["original"]).toBe("none");
      expect(entries[1]?.["kind"]).toBe("not-held");
      expect(entries[1]?.["original"]).toBe("none");

      const realPlain = spawnCliPlain(
        evidenceShowConsumerCliPath,
        claimArgsFor(seeded.wiki),
        { extraEnv: env },
      );
      expect(realPlain.exitCode, realPlain.stderr).toBe(0);
      expect(realPlain.stdout).toContain(
        "chat:ada-april (2026-04-12 · chat · direct · interaction · original: none)",
      );
      expect(realPlain.stdout).toContain(
        "chat:missing-item (not held: locator · original: none)",
      );
    },
    realProcessTimeout,
  );

  test("leaks zero real original text from chat-fixture.json across whole-note and single-reference JSON, plain output, and XDG_STATE_HOME", async () => {
    const firstLocator = schemedLocator("chat", chatFixtureIds[0], "thread");
    const secondLocator = schemedLocator("chat", chatFixtureIds[1], "thread");
    const fixtureResolver = createFixtureOriginalResolver({
      fixturePath: chatFixturePath,
      idField: "messageId",
      textField: "text",
      readIdentity: (locator) =>
        readOpaqueV1Identity(locator, chatFixturePattern),
    });

    const originalTexts: string[] = [];
    for (const locator of [firstLocator, secondLocator]) {
      const outcome = await fixtureResolver(locator);
      expect(outcome.status).toBe("found");
      if (outcome.status === "found") {
        expect(outcome.text.length).toBeGreaterThan(0);
        originalTexts.push(outcome.text);
      }
    }
    expect(originalTexts).toHaveLength(2);

    const isolatedState = testFolder("evidence-show-zero-leak-state-");
    try {
      const seeded = await seedChatFixtureWiki(isolatedState, [
        firstLocator,
        secondLocator,
      ]);
      try {
        const wholeNoteArgs = [
          "evidence",
          "show",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
        ];
        const singleRefArgs = [...wholeNoteArgs, "--reference", firstLocator];

        const wholeJson = await captureInProcessRun(seeded.cli, wholeNoteArgs);
        const wholePlain = await captureProcessRun(seeded.cli, wholeNoteArgs);
        const singleJson = await captureInProcessRun(seeded.cli, singleRefArgs);
        const singlePlain = await captureProcessRun(seeded.cli, singleRefArgs);

        expect(wholeJson.outcome.kind).toBe("envelope");
        expect(wholePlain.exitCode, wholePlain.stderr).toBe(0);
        expect(singleJson.outcome.kind).toBe("envelope");
        expect(singlePlain.exitCode, singlePlain.stderr).toBe(0);

        const stateFiles = collectFilesRecursive(isolatedState);
        expect(stateFiles.length).toBeGreaterThan(0);

        const scannedBuffers: Buffer[] = [
          Buffer.from(wholeJson.stdout, "utf8"),
          Buffer.from(wholeJson.stderr, "utf8"),
          Buffer.from(wholeJson.envelopeJson, "utf8"),
          Buffer.from(wholePlain.stdout, "utf8"),
          Buffer.from(wholePlain.stderr, "utf8"),
          Buffer.from(singleJson.stdout, "utf8"),
          Buffer.from(singleJson.stderr, "utf8"),
          Buffer.from(singleJson.envelopeJson, "utf8"),
          Buffer.from(singlePlain.stdout, "utf8"),
          Buffer.from(singlePlain.stderr, "utf8"),
          ...stateFiles.map((file) => readFileSync(file)),
        ];
        const combinedBytes = Buffer.concat(scannedBuffers);
        for (const originalText of originalTexts) {
          expect(
            combinedBytes.includes(Buffer.from(originalText, "utf8")),
          ).toBe(false);
        }
      } finally {
        rmSync(seeded.wiki, { recursive: true, force: true });
      }
    } finally {
      rmSync(isolatedState, { recursive: true, force: true });
    }
  });

  test("proves structurally that no resolver can reach src/relationship/evidence-show", () => {
    const evidenceShowRoot = join(root, "src/relationship/evidence-show");
    const tsFiles = collectFilesRecursive(evidenceShowRoot).filter((file) =>
      file.endsWith(".ts"),
    );
    expect(tsFiles.length).toBeGreaterThan(0);

    for (const file of tsFiles) {
      const source = readFileSync(file, "utf8");
      const locatorImports = [
        ...source.matchAll(
          /^\s*import\s+[\s\S]*?from\s+["'][^"']*ingestion\/locator[^"']*["'];?/gm,
        ),
      ];
      for (const match of locatorImports) {
        expect(match[0].trimStart().startsWith("import type ")).toBe(true);
      }
      expect(source).not.toMatch(
        /(?:require|\bimport)\s*\([^)]*ingestion\/locator/,
      );
      expect(source).not.toContain("OriginalResolver");
      expect(source).not.toContain("createFixtureOriginalResolver");
    }
  });
});
