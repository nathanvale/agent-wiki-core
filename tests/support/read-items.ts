import { expect } from "bun:test";
import { originKey, partyKey } from "agent-wiki-core/ingestion";
import type {
  IngestionDeclarations,
  OriginKey,
  PartyKey,
  ReadStoredItemsOptions,
} from "agent-wiki-core/ingestion";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { exampleDeclarationsOracle } from "./ingestion.ts";
import { pushArguments } from "./ingestion-wiki.ts";

const readItemsSecret = new Uint8Array(32).fill(0x5a);

const readItemsDeclarations: IngestionDeclarations = {
  ...exampleDeclarationsOracle,
  sources: {
    ...exampleDeclarationsOracle.sources,
    tasks: { channels: [] },
    calendar: { channels: [] },
  },
  kinds: {
    ...exampleDeclarationsOracle.kinds,
    followup: { text: false, undated: true },
    note: { text: false, undated: true },
  },
};

export function testPartyKey(email: string): PartyKey {
  const result = partyKey({
    kind: "email",
    handle: email,
    secret: readItemsSecret,
  });
  if (!result.ok) throw new Error(`Expected valid partyKey for ${email}.`);
  return result.key;
}

export function testOriginKey(origin: string): OriginKey {
  const result = originKey({ origin, secret: readItemsSecret });
  if (!result.ok) throw new Error(`Expected valid originKey for ${origin}.`);
  return result.key;
}

export async function pushReadItemsBatch(
  stateHome: string,
  wiki: string,
  batch: Readonly<Record<string, unknown>>,
): Promise<void> {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: readItemsDeclarations.sources,
    ingestionKinds: readItemsDeclarations.kinds,
  });
  const pushed = await cli.inProcess(pushArguments(wiki, batch));
  expect(pushed.kind).toBe("envelope");
  if (pushed.kind !== "envelope") return;
  expect(pushed.exitCode, pushed.envelope.message).toBe(0);
}

export function readItemsBaseOptions(
  stateHome: string,
  wiki: string,
): ReadStoredItemsOptions {
  return {
    cli: "fixture-wiki",
    wikiRoot: wiki,
    environment: { XDG_STATE_HOME: stateHome },
  };
}
