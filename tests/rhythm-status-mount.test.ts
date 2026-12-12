import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { createChapterApplyCli } from "./support/chapter-apply.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const rhythmIdentity = "fixture-wiki.rhythm.status";

describe("rhythm status mounting", () => {
  test("is offered only when ingestion and relationship are both on, which needs a declared time zone", async () => {
    const ingestionOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
    });
    const relationshipOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: false,
      relationship: defaultCombinedRelationshipSettings,
    });
    const { timeZone, ...relationshipWithoutZone } =
      defaultCombinedRelationshipSettings;
    expect(timeZone).toBe("Europe/Lisbon");
    expect(() =>
      fixtureWiki({
        environment: { XDG_STATE_HOME: newStateHome() },
        ingestion: true,
        relationship: relationshipWithoutZone,
      }),
    ).toThrow(/timeZone is required when both ingestion and relationship/);
    const both = createChapterApplyCli({ stateHome: newStateHome() });
    const helps = await Promise.all(
      [ingestionOnly, relationshipOnly, both].map((cli) =>
        cli.inProcess(["--help"]),
      ),
    );
    expect(
      helps.map((help) =>
        help.kind === "envelope"
          ? help.envelope.availablePaths.includes(rhythmIdentity)
          : null,
      ),
    ).toEqual([false, false, true]);
  });

  test(
    "is an inspect command whose only option is --wiki and that declares no ingestion station",
    () => {
      const discovery = runConsumerCli(
        ["--discover-command", rhythmIdentity],
        testTimeoutForCommands(2),
        { FIXTURE_WIKI_INGESTION: "on", FIXTURE_WIKI_RELATIONSHIP: "on" },
      );
      expect(discovery.exitCode, discovery.envelope.message).toBe(0);
      const data = readObject(
        discovery.envelope.result.data,
        "discover data",
        (record) => record,
      );
      const input = readObject(data["input"], "input", (record) => record);
      const options = Array.isArray(input["options"]) ? input["options"] : [];
      expect(
        options.map(
          (entry: unknown) =>
            readObject(entry, "option", (record) => record)["name"],
        ),
      ).toEqual(["--wiki"]);
      expect(JSON.stringify(data)).not.toContain("DOMAIN_INGESTION_");
      const command = readObject(
        data["command"],
        "command",
        (record) => record,
      );
      expect(command["effectClass"]).toBe("inspect");
    },
    testTimeoutForCommands(2),
  );
});
