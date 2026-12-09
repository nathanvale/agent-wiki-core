import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { opaqueCode } from "agent-wiki-core/ingestion";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { PrivacyLevel } from "../../src/note-surface/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { pushBatchInProcess } from "./chapter-plan.ts";
import { writeArchetypeTable } from "./highest-level.ts";
import { firstStoreId } from "./ingestion-wiki.ts";
import { readObject } from "./json.ts";
import { linkRefA } from "./link-guard.ts";
import {
  blockPutArgv,
  chapterFields,
  writeRecordedBlocks,
} from "./relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./relationship.ts";
import { testFolder } from "./test-folder.ts";
import { setAdaArchetype } from "./withheld-rows.ts";

const fixedClock = "2026-05-15T12:00:00Z";

export function schemedLocator(
  source: string,
  rawId: string,
  pathPrefix?: string,
): string {
  const encoded = opaqueCode(new TextEncoder().encode(rawId));
  if (!encoded.ok) throw new Error(`Failed to encode locator for ${rawId}.`);
  const prefix = pathPrefix === undefined ? "" : `${pathPrefix}/`;
  return `${source}:${prefix}v1.${encoded.code}`;
}

export const schemedSources: IngestionDeclarations["sources"] = {
  chat: {
    channels: ["direct", "group"],
    countName: { one: "text", many: "texts" },
    locator: { identity: "source-id", versions: [1] },
  },
  mail: { channels: ["inbox"], countName: { one: "email", many: "emails" } },
  reflection: { channels: [] },
};

export const chatAdaOpen = schemedLocator("chat", "ada-open-1");
export const chatAdaRetracted = schemedLocator("chat", "ada-retracted-1");
export const chatOther = schemedLocator("chat", "other-record-1");
export const chatAbsent = schemedLocator("chat", "ada-absent-1");
export const mailUnschemed = "mail:ada-unschemed-1";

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

export async function seedSchemedWiki(options: {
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

export async function queryEvidenceEntry(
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
