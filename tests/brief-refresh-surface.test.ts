import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runBriefRefreshInProcess } from "./support/brief-refresh.ts";
import {
  createChapterApplyCli,
  createChapterApplyWiki,
} from "./support/chapter-apply.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const briefIdentity = "fixture-wiki.brief.refresh";

describe("brief refresh surface and mounting", () => {
  test(
    "discovers --record and --all under one exclusive constraint with --rescue",
    () => {
      const discovery = runConsumerCli(
        ["--discover-command", briefIdentity],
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
      ).toEqual(["--wiki", "--record", "--all", "--rescue", "--unattended"]);
      expect(input["constraints"]).toEqual([
        { kind: "exclusive", members: ["--record", "--all"] },
      ]);
    },
    testTimeoutForCommands(2),
  );

  test("is not mounted when only ingestion or only relationship is on", async () => {
    const ingestionOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
    });
    const relationshipOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: false,
      relationship: defaultCombinedRelationshipSettings,
    });
    const both = createChapterApplyCli({ stateHome: newStateHome() });
    const helps = await Promise.all(
      [ingestionOnly, relationshipOnly, both].map((cli) =>
        cli.inProcess(["--help"]),
      ),
    );
    expect(
      helps.map((help) =>
        help.kind === "envelope"
          ? help.envelope.availablePaths.includes(briefIdentity)
          : null,
      ),
    ).toEqual([false, false, true]);
  });

  test("with both on and no wiki time zone declared, no tool is built, so brief refresh is never offered", () => {
    const { timeZone, ...relationshipWithoutZone } =
      defaultCombinedRelationshipSettings;
    expect(timeZone).toBe("Europe/Lisbon");
    expect(() =>
      fixtureWiki({
        environment: { XDG_STATE_HOME: newStateHome() },
        ingestion: true,
        relationship: relationshipWithoutZone,
      }),
    ).toThrow(
      "Invalid calendar settings: timeZone is required when both ingestion and relationship are enabled.",
    );
  });

  test("a run with neither --record nor --all is refused and changes nothing", async () => {
    const wiki = createChapterApplyWiki();
    const cli = createChapterApplyCli({ stateHome: newStateHome() });
    const neither = await runBriefRefreshInProcess(cli, wiki, []);
    expect(neither.exitCode, neither.envelope.message).toBe(3);
    expect(neither.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(neither.envelope.result.transactionState).toBe("unchanged");
    expect(neither.envelope.message).toContain("--record");
    expect(neither.envelope.message).toContain("--all");
  });

  test("--record and --all together are refused as an invalid invocation", async () => {
    const wiki = createChapterApplyWiki();
    const cli = createChapterApplyCli({ stateHome: newStateHome() });
    const both = await runBriefRefreshInProcess(cli, wiki, [
      "--record",
      "person_ada",
      "--all",
    ]);
    expect(both.exitCode, both.envelope.message).toBe(2);
    expect(both.envelope.result.causeCode).toBe("USAGE_INVALID_INVOCATION");
  });

  test("a blank --record is refused like a missing one", async () => {
    const wiki = createChapterApplyWiki();
    const cli = createChapterApplyCli({ stateHome: newStateHome() });
    const blank = await runBriefRefreshInProcess(cli, wiki, ["--record", "  "]);
    expect(blank.exitCode, blank.envelope.message).toBe(3);
    expect(blank.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(blank.envelope.message).toContain("non-blank --record");
  });
});
