import { describe, expect, test } from "bun:test";
import { wikiCoreCauses } from "agent-wiki-core/commands";
import type { NoteSurface } from "agent-wiki-core/notes";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

function unavailableSurface(retryAfterMs?: number): NoteSurface {
  const base = memoryNoteSurface({
    records: [
      {
        recordId: "person_ada",
        family: "person",
        location: { label: "wiki/people/ada-mercer.md", href: null },
        sections: { Relationship: [] },
      },
    ],
  });
  const fault = {
    kind: "unavailable" as const,
    repair: "Wait for the note surface to respond, then run the command again.",
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  };
  return {
    profile: base.profile,
    list: () => base.list(),
    read: () => Promise.resolve({ kind: "refused", fault }),
    prepare: (input) => base.prepare(input),
    preflight: (prepared, signal) => base.preflight(prepared, signal),
    publish: (prepared, run) => base.publish(prepared, run),
    removeSavedFile: (savedName) => base.removeSavedFile(savedName),
    landed: (savedName) => base.landed(savedName),
  };
}

describe("spec O check 1: public surface, causes, mounting and unavailable surface", () => {
  test("wikiCoreCauses declares the five DOMAIN_WIKI_WRITE_* causes with carriesData: true on REFUSED and UNAVAILABLE", () => {
    expect(wikiCoreCauses.DOMAIN_WIKI_WRITE_REFUSED).toEqual({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "next",
      carriesData: true,
    });
    expect(wikiCoreCauses.DOMAIN_WIKI_WRITE_UNAVAILABLE).toEqual({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "handoff",
      carriesData: true,
    });
    expect(wikiCoreCauses.DOMAIN_WIKI_WRITE_HELD).toEqual({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "handoff",
    });
    expect(wikiCoreCauses.DOMAIN_WIKI_WRITE_UNRESOLVED).toEqual({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "handoff",
    });
    expect(wikiCoreCauses.DOMAIN_WIKI_WRITE_UNCONFIRMED).toEqual({
      outcome: "failed",
      transactionState: "unknown",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "handoff",
    });
  });

  test("discovers chapter apply with --draft, --revise, and --repair under exclusive and requires constraints when both ingestion and relationship are on, and omits it when only one is on", () => {
    const discovery = runConsumerCli(
      ["--discover-command", "fixture-wiki.chapter.apply"],
      realProcessTimeout,
      {
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
      },
    );
    expect(discovery.exitCode, discovery.envelope.message).toBe(0);
    const data = readObject(
      discovery.envelope.result.data,
      "discover-command data",
      (record) => record,
    );
    const input = readObject(data["input"], "discover input", (r) => r);
    const options = input["options"];
    if (!Array.isArray(options)) {
      throw new Error("Expected options array in discover-command.");
    }
    const optionEntries = options.map((entry: unknown) =>
      readObject(entry, "option", (r) => r),
    );
    const optionNames = optionEntries.map((entry) => entry["name"]);
    expect(optionNames).toEqual([
      "--wiki",
      "--record",
      "--draft",
      "--revise",
      "--repair",
      "--unattended",
    ]);
    const draftOption = optionEntries.find(
      (entry) => entry["name"] === "--draft",
    );
    const reviseOption = optionEntries.find(
      (entry) => entry["name"] === "--revise",
    );
    const repairOption = optionEntries.find(
      (entry) => entry["name"] === "--repair",
    );
    expect(draftOption?.["required"]).toBe(false);
    expect(reviseOption?.["required"]).toBe(false);
    expect(repairOption?.["required"]).toBe(false);
    expect(repairOption?.["value"]).toBeNull();
    expect(input["constraints"]).toEqual([
      { kind: "exclusive", members: ["--draft", "--repair"] },
      { kind: "requires", ifPresent: "--revise", thenPresent: "--draft" },
    ]);

    const ingestionOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
    });
    const relationshipOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: false,
      relationship: defaultCombinedRelationshipSettings,
    });

    return Promise.all([
      ingestionOnly.inProcess(["--help"]),
      relationshipOnly.inProcess(["--help"]),
    ]).then(([ingHelp, relHelp]) => {
      expect(ingHelp.kind).toBe("envelope");
      if (ingHelp.kind === "envelope") {
        expect(ingHelp.envelope.availablePaths).not.toContain(
          "fixture-wiki.chapter.apply",
        );
      }
      expect(relHelp.kind).toBe("envelope");
      if (relHelp.kind === "envelope") {
        expect(relHelp.envelope.availablePaths).not.toContain(
          "fixture-wiki.chapter.apply",
        );
      }
    });
  });

  test("an unavailable surface returns DOMAIN_WIKI_WRITE_UNAVAILABLE with retryAfterMs when given and null when absent", async () => {
    const wiki = createChapterApplyWiki();
    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter("Ada is a friend from the allotment.", [
        "### 2026-04 April · Seedlings planted\n\n1 Apr to 30 Apr 2026 · 0 items · no gaps · approved by Ada",
      ]),
    );

    const cliWithWait = createChapterApplyCli({
      stateHome: newStateHome(),
      noteSurface: () => unavailableSurface(4500),
    });
    const withWait = await runChapterApplyInProcess(
      cliWithWait,
      wiki,
      draftPath,
    );
    expect(withWait.exitCode, withWait.envelope.message).toBe(3);
    expect(withWait.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNAVAILABLE",
    );
    expect(withWait.envelope.result.data).toEqual({ retryAfterMs: 4500 });

    const cliNoWait = createChapterApplyCli({
      stateHome: newStateHome(),
      noteSurface: () => unavailableSurface(),
    });
    const noWait = await runChapterApplyInProcess(cliNoWait, wiki, draftPath);
    expect(noWait.exitCode, noWait.envelope.message).toBe(3);
    expect(noWait.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNAVAILABLE",
    );
    expect(noWait.envelope.result.data).toEqual({ retryAfterMs: null });
  });

  test("refuses a run with neither --draft nor --repair with DOMAIN_PRECONDITION_UNMET and refuses both modes together", async () => {
    const wiki = createChapterApplyWiki();
    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter("Ada is a friend from the allotment.", [
        "### 2026-04 April · Seedlings planted\n\n1 Apr to 30 Apr 2026 · 0 items · no gaps · approved by Ada",
      ]),
    );
    const cli = createChapterApplyCli({ stateHome: newStateHome() });

    const neither = await cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(neither.kind).toBe("envelope");
    if (neither.kind !== "envelope") return;
    expect(neither.exitCode, neither.envelope.message).toBe(3);
    expect(neither.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(neither.envelope.result.transactionState).toBe("unchanged");
    expect(neither.envelope.message).toContain("--draft");
    expect(neither.envelope.message).toContain("--repair");

    const both = await cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
      "--repair",
    ]);
    expect(both.kind).toBe("envelope");
    if (both.kind !== "envelope") return;
    expect(both.exitCode, both.envelope.message).toBe(2);
    expect(both.envelope.result.causeCode).toBe("USAGE_INVALID_INVOCATION");
  });
});
