import { describe, expect, test } from "bun:test";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity, wikiCoreFor } from "agent-wiki-core/commands";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { assertIngestionDeclarations } from "../src/ingestion/rules.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root } from "./support/wiki.ts";

const sentinelKindName = "sentinel-strictest-kind-9412";

function makeStateHandle(stateHome: string) {
  return stateAddon({
    root: stateHome,
    report: stateReportIdentity("test-cli"),
  });
}

function strictestIngestionOption(stateHome: string) {
  const sources: IngestionDeclarations["sources"] = {
    chat: { channels: ["direct"] },
    mail: { channels: ["inbox"] },
    reflection: { channels: [] },
  };
  const kinds: IngestionDeclarations["kinds"] = {
    "own-words": { text: { maxCharacters: 2000 } },
    [sentinelKindName]: { text: false, holds: "strictest" },
  };
  return {
    sources,
    kinds,
    families: ["person"],
    ownWordsSource: "reflection",
    state: makeStateHandle(stateHome),
  };
}

function catchErrorMessage(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof Error) return error.message;
    throw error;
  }
  throw new Error("Expected action to throw an Error.");
}

describe("spec S deferred follow-up: strictest-only item kind holds guard", () => {
  test("case 1: holds strictest when relationship is absent throws without echoing kind name", () => {
    const stateHome = newStateHome();
    const message = catchErrorMessage(() =>
      wikiCoreFor("test-cli", {
        repoRoot: root,
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: strictestIngestionOption(stateHome),
      }),
    );

    expect(message).toMatch(/holds "strictest"/);
    expect(message).toContain("a wiki that may hold strictest notes");
    expect(message).toMatch(/Repair:/);
    expect(message).not.toContain(sentinelKindName);
  });

  test("case 2: holds strictest when relationship.highestLevel is normal throws without echoing kind name", () => {
    const stateHome = newStateHome();
    const relationship: RelationshipSettings = {
      ...defaultCombinedRelationshipSettings,
      highestLevel: "normal",
    };
    const message = catchErrorMessage(() =>
      wikiCoreFor("test-cli", {
        repoRoot: root,
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: strictestIngestionOption(stateHome),
        relationship,
      }),
    );

    expect(message).toMatch(/holds "strictest"/);
    expect(message).toContain("a wiki that may hold strictest notes");
    expect(message).toContain('"normal"');
    expect(message).toMatch(/Repair:/);
    expect(message).not.toContain(sentinelKindName);
  });

  test("case 3: holds strictest when relationship.highestLevel is high (explicit or omitted default) throws without echoing kind name", () => {
    const stateHome = newStateHome();
    const explicitHighMessage = catchErrorMessage(() =>
      wikiCoreFor("test-cli", {
        repoRoot: root,
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: strictestIngestionOption(stateHome),
        relationship: {
          ...defaultCombinedRelationshipSettings,
          highestLevel: "high",
        },
      }),
    );
    const defaultHighMessage = catchErrorMessage(() =>
      wikiCoreFor("test-cli", {
        repoRoot: root,
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: strictestIngestionOption(stateHome),
        relationship: {
          ...defaultCombinedRelationshipSettings,
        },
      }),
    );

    expect(explicitHighMessage).toMatch(/holds "strictest"/);
    expect(explicitHighMessage).toContain('"high"');
    expect(explicitHighMessage).toMatch(/Repair:/);
    expect(explicitHighMessage).not.toContain(sentinelKindName);

    expect(defaultHighMessage).toMatch(/holds "strictest"/);
    expect(defaultHighMessage).toContain('"high"');
    expect(defaultHighMessage).toMatch(/Repair:/);
    expect(defaultHighMessage).not.toContain(sentinelKindName);
  });

  test("case 4: holds strictest succeeds when relationship.highestLevel is strictest on a custom strictest surface and throws on shipped high surface", () => {
    const stateHome = newStateHome();
    const strictestSurface = memoryNoteSurface({
      wikiRoot: "",
      profile: {
        surface: "strictest-memory",
        highestLevel: "strictest",
      },
    });
    const relationship: RelationshipSettings = {
      ...defaultCombinedRelationshipSettings,
      highestLevel: "strictest",
    };

    expect(() =>
      wikiCoreFor("test-cli", {
        repoRoot: root,
        environment: { XDG_STATE_HOME: stateHome },
        noteSurface: () => strictestSurface,
        ingestion: strictestIngestionOption(stateHome),
        relationship,
      }),
    ).not.toThrow();

    const shippedSurfaceMessage = catchErrorMessage(() =>
      wikiCoreFor("test-cli", {
        repoRoot: root,
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: strictestIngestionOption(stateHome),
        relationship,
      }),
    );
    expect(shippedSurfaceMessage).toMatch(/strictest.*high.*Repair:/);
    expect(shippedSurfaceMessage).not.toContain(sentinelKindName);
  });

  test("case 5: invalid holds values are rejected by assertIngestionDeclarations and wikiCoreFor without echoing kind name or value", () => {
    const stateHome = newStateHome();
    const bogusValue = "bogus-level-9412";

    const directHighMessage = catchErrorMessage(() =>
      assertIngestionDeclarations({
        sources: { chat: { channels: ["direct"] } },
        kinds: { [sentinelKindName]: { text: false, holds: "high" } },
        families: ["person"],
      }),
    );
    expect(directHighMessage).toMatch(/holds rule must be "strictest"/);
    expect(directHighMessage).toMatch(/Repair:/);
    expect(directHighMessage).not.toContain(sentinelKindName);

    const wikiCoreBogusMessage = catchErrorMessage(() =>
      Reflect.apply(wikiCoreFor, undefined, [
        "test-cli",
        {
          repoRoot: root,
          environment: { XDG_STATE_HOME: stateHome },
          ingestion: {
            sources: { chat: { channels: ["direct"] } },
            kinds: { [sentinelKindName]: { text: false, holds: bogusValue } },
            families: ["person"],
            state: makeStateHandle(stateHome),
          },
        },
      ]),
    );
    expect(wikiCoreBogusMessage).toMatch(/holds rule must be "strictest"/);
    expect(wikiCoreBogusMessage).toMatch(/Repair:/);
    expect(wikiCoreBogusMessage).not.toContain(sentinelKindName);
    expect(wikiCoreBogusMessage).not.toContain(bogusValue);
  });
});
