import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import {
  obsidianNoteSurface,
  publishSection,
  readSection,
} from "agent-wiki-core/notes";
import type {
  NoteSurfaceFactory,
  ObservedBlock,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { collectFilesRecursively } from "./support/files.ts";
import {
  ingestionWiki,
  newStateHome,
  runFixtureInProcess,
} from "./support/ingestion-wiki.ts";
import {
  forwardedSurface,
  noteWithSection,
} from "./support/obsidian-note-surface.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const recordId = "person_ada_example";
const section = "Fixture blocks";
const notePath = "wiki/people/ada-example.md";
const storeFolder = "fixture-wiki/item-store";

type Effects = {
  readonly note: string;
  readonly state: Readonly<Record<string, string>>;
};

function effectsOf(wiki: string, stateHome: string, folder = ""): Effects {
  const state: Record<string, string> = {};
  const root = join(stateHome, folder);
  for (const file of collectFilesRecursively(root).toSorted()) {
    state[file] = createHash("sha256")
      .update(readFileSync(join(root, file)))
      .digest("hex");
  }
  return { note: readFileSync(join(wiki, notePath), "utf8"), state };
}

function putArguments(
  wiki: string,
  key: string,
  extra: readonly string[] = [],
): readonly string[] {
  return [
    "fixture-block",
    "put",
    "--wiki",
    wiki,
    "--record",
    recordId,
    "--key",
    key,
    "--plain",
    `### ${key}\n- Written by the command`,
    "--written-on",
    "2026-12-01",
    ...extra,
  ];
}

type SeededWiki = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly run: (
    argv: readonly string[],
    noteSurface?: NoteSurfaceFactory,
  ) => ReturnType<ReturnType<typeof fixtureWiki>["inProcess"]>;
};

async function seededWiki(): Promise<SeededWiki> {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({
    notes: { [notePath]: noteWithSection(recordId, section, "") },
  });
  const run: SeededWiki["run"] = (argv, noteSurface = obsidianNoteSurface) =>
    fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface,
    }).inProcess(argv);
  const seeded = await run(putArguments(wiki, "Standing facts"));
  if (seeded.kind !== "envelope" || seeded.exitCode !== 0) {
    throw new Error("Seeding the wiki failed.");
  }
  return { wiki, stateHome, run };
}

async function refusedWithoutEffect(
  seeded: SeededWiki,
  write: () => Promise<string>,
): Promise<string> {
  const before = effectsOf(seeded.wiki, seeded.stateHome);
  const message = await write();
  expect(effectsOf(seeded.wiki, seeded.stateHome)).toEqual(before);
  return message;
}

async function sectionWriteMessage(
  seeded: SeededWiki,
  edit: (
    baseBlocks: readonly ObservedBlock[],
    foreignBlocks: readonly ObservedBlock[],
  ) => SectionEditEntry[],
): Promise<string> {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: seeded.stateHome },
    ingestion: true,
  });
  const access = cli.sectionAccessFor(seeded.wiki);
  const read = await readSection(access, recordId, section);
  if (read.kind !== "read") return `read ${read.fault.kind}`;
  const outcome = publishSection(access, {
    base: read.section,
    edit: edit(read.section.note.blocks, await foreignBlocks(seeded)),
    headerFields: [],
    fields: {},
    privacy: "normal",
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  return outcome.kind === "refused"
    ? `${outcome.fault.kind}: ${outcome.fault.repair}`
    : "ready";
}

async function foreignBlocks(
  seeded: SeededWiki,
): Promise<readonly ObservedBlock[]> {
  const surface = obsidianNoteSurface({
    wikiRoot: seeded.wiki,
    families: ["person"],
  });
  const read = await surface.read(recordId, section);
  return read.kind === "read" ? read.note.blocks : [];
}

describe("block markers check 7: every refusal comes before any effect", () => {
  test(
    "block markers check 7: privacy above the profile is privacy-refused with surface, store and journal unchanged",
    async () => {
      const seeded = await seededWiki();
      const message = await refusedWithoutEffect(seeded, async () => {
        const outcome = await seeded.run(
          putArguments(seeded.wiki, "Private facts", [
            "--privacy",
            "strictest",
          ]),
        );
        return outcome.kind === "envelope" ? outcome.envelope.message : "";
      });
      expect(message).toContain("privacy-refused");
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 7: a repeated key is invalid-edit with surface, store and journal unchanged",
    async () => {
      const seeded = await seededWiki();
      const put = {
        kind: "put" as const,
        block: {
          key: "Twice",
          plain: "### Twice\n- Once",
          appearance: { kind: "draft" as const },
        },
      };
      const message = await refusedWithoutEffect(seeded, () =>
        sectionWriteMessage(seeded, (baseBlocks) => [
          ...baseBlocks.map((block) => ({ kind: "keep" as const, block })),
          put,
          put,
        ]),
      );
      expect(message).toContain("invalid-edit");
      expect(message).toContain('"Twice"');
    },
    testTimeoutForCommands(2),
  );

  test(
    "block markers check 7: a keep with a foreign handle is invalid-edit with surface, store and journal unchanged",
    async () => {
      const seeded = await seededWiki();
      const message = await refusedWithoutEffect(seeded, () =>
        sectionWriteMessage(seeded, (_baseBlocks, foreign) =>
          foreign.map((block) => ({ kind: "keep" as const, block })),
        ),
      );
      expect(message).toContain("invalid-edit");
    },
    testTimeoutForCommands(2),
  );

  test(
    "block markers check 7: an owner save before preflight is a conflict with surface, store and journal unchanged",
    async () => {
      const seeded = await seededWiki();
      const ownerText = `${readFileSync(join(seeded.wiki, notePath), "utf8")}\nOwner line typed before preflight.\n`;
      const before = effectsOf(seeded.wiki, seeded.stateHome, storeFolder);
      expect(Object.keys(before.state)).not.toEqual([]);
      const outcome = await runFixtureInProcess(
        seeded.stateHome,
        putArguments(seeded.wiki, "More facts"),
        {
          stateHandle: (state) => ({
            ...state,
            transaction: (context, declaration, work) =>
              state.transaction(
                context,
                declaration,
                (transaction, published) => {
                  writeFileSync(join(seeded.wiki, notePath), ownerText);
                  return work(transaction, published);
                },
              ),
          }),
        },
      );
      expect(
        outcome.kind === "envelope" ? outcome.envelope.message : "",
      ).toContain("conflict");
      expect(
        outcome.kind === "envelope"
          ? outcome.envelope.result.transactionState
          : null,
      ).toBe("unchanged");
      expect(effectsOf(seeded.wiki, seeded.stateHome, storeFolder)).toEqual({
        ...before,
        note: ownerText,
      });
    },
    testTimeoutForCommands(2),
  );

  test(
    "block markers check 7: an owner save after preflight ends unconfirmed with the owner's bytes kept, and the next read settles never started",
    async () => {
      const seeded = await seededWiki();
      const path = join(seeded.wiki, notePath);
      const ownerText = `${readFileSync(path, "utf8")}\nOwner line typed after preflight.\n`;
      const outcome = await seeded.run(
        putArguments(seeded.wiki, "More facts"),
        (mount) => {
          const real = createObsidianNoteSurface(mount);
          return {
            ...forwardedSurface(real),
            publish: (prepared, run) =>
              real.publish(prepared, {
                ...run,
                checkpoint: async (savedName) => {
                  await run.checkpoint(savedName);
                  writeFileSync(path, ownerText);
                },
              }),
            savedNameFor: (prepared, operationId) =>
              real.savedNameFor?.(prepared, operationId) ?? null,
          };
        },
      );
      expect(
        outcome.kind === "envelope" ? outcome.envelope.result.causeCode : null,
      ).toBe("DOMAIN_INGESTION_UNCONFIRMED");
      expect(readFileSync(path, "utf8")).toBe(ownerText);
      const temporaryFiles = () =>
        collectFilesRecursively(join(seeded.wiki, "wiki/people")).filter(
          (name) => name.endsWith(".tmp"),
        );
      expect(temporaryFiles()).toHaveLength(1);
      const access = fixtureWiki({
        environment: { XDG_STATE_HOME: seeded.stateHome },
        ingestion: true,
      }).sectionAccessFor(seeded.wiki);
      const read = await readSection(access, recordId, section);
      expect(
        read.kind === "read" ? [...read.section.entries.keys()] : null,
      ).toEqual(["Standing facts"]);
      const check = await seeded.run([
        "family",
        "check",
        "--wiki",
        seeded.wiki,
      ]);
      expect(
        readFamilyCheckFindings(
          check.kind === "envelope" ? check.envelope.result.data : null,
        ),
      ).toEqual([]);
      const next = await seeded.run(putArguments(seeded.wiki, "More facts"));
      expect(next.kind === "envelope" ? next.exitCode : null).toBe(0);
      expect(temporaryFiles()).toEqual([]);
    },
    testTimeoutForCommands(4),
  );
});

describe("block markers check 7: spec X check 7 holds on the in-memory surface", () => {
  test(
    "block markers check 7: strictest privacy is privacy-refused and a change between read and preflight is a conflict, each with surface, store and journal unchanged",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const surface = memoryNoteSurface({
        records: [
          {
            recordId,
            family: "person",
            title: "Ada Example",
            sections: { [section]: [] },
          },
        ],
      });
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        noteSurface: () => surface,
      });
      const seeded = await cli.inProcess(putArguments(wiki, "Standing facts"));
      expect(seeded.kind === "envelope" ? seeded.exitCode : null).toBe(0);
      const blocksNow = async () => {
        const read = await surface.read(recordId, section);
        return read.kind === "read"
          ? read.note.blocks.map((block) => block.plain)
          : [];
      };
      const before = {
        blocks: await blocksNow(),
        state: effectsOf(wiki, stateHome).state,
      };
      const storeBefore = effectsOf(wiki, stateHome, storeFolder).state;
      expect(Object.keys(storeBefore)).not.toEqual([]);
      const privacy = await cli.inProcess(
        putArguments(wiki, "Private facts", ["--privacy", "strictest"]),
      );
      expect(
        privacy.kind === "envelope" ? privacy.envelope.message : "",
      ).toContain("privacy-refused");
      expect({
        blocks: await blocksNow(),
        state: effectsOf(wiki, stateHome).state,
      }).toEqual(before);
      const conflict = await fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        noteSurface: () => surface,
        stateHandle: (state) => ({
          ...state,
          transaction: (context, declaration, work) =>
            state.transaction(
              context,
              declaration,
              (transaction, published) => {
                surface.addBlock(recordId, section, {
                  plain: "### Owner block\nTyped before preflight.",
                });
                return work(transaction, published);
              },
            ),
        }),
      }).inProcess(putArguments(wiki, "More facts"));
      expect(
        conflict.kind === "envelope" ? conflict.envelope.message : "",
      ).toContain("conflict");
      expect(
        conflict.kind === "envelope"
          ? conflict.envelope.result.transactionState
          : null,
      ).toBe("unchanged");
      expect(effectsOf(wiki, stateHome, storeFolder).state).toEqual(
        storeBefore,
      );
    },
    testTimeoutForCommands(3),
  );
});
