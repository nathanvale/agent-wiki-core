import { describe, expect, test } from "bun:test";
import type { BlockReplacement } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import {
  currentUtcDay,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";
import { runSectionWrite } from "./support/section-write.ts";

describe("spec X pending publication", () => {
  test("family check reports one pending-publication finding with the pending command as repair, refuses another intent key, and resumes under the same intent key", async () => {
    const today = currentUtcDay();
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true, {
      publication: "recoverable-steps",
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const twoPuts: readonly BlockReplacement[] = [
      {
        key: "2027-03 March",
        plain: "### 2027-03 March\nFirst stepped block.",
        appearance: { kind: "command", writtenOn: today },
      },
      {
        key: "2027-04 April",
        plain: "### 2027-04 April\nSecond stepped block.",
        appearance: { kind: "command", writtenOn: today },
      },
    ];
    surface.failNextPublishAt("after-block-0");
    const stopped = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-part-written-1",
      puts: twoPuts,
      fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=2" },
    });
    expect(
      stopped.kind === "committed" && stopped.outcome.kind === "unconfirmed",
    ).toBe(true);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind === "envelope" && checkRun.exitCode === 0).toBe(true);
    if (checkRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
      const pendingFindings = findings.filter(
        (finding) => finding.kind === "pending-publication",
      );
      expect(pendingFindings).toHaveLength(1);
      expect(pendingFindings[0]?.check).toBe("surface");
      expect(pendingFindings[0]?.detail).toContain("fixture-block put");
    }

    const otherAttempt = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.other.write",
      operationId: "op-other-intent",
      puts: [
        {
          key: "2027-05 May",
          plain: "### 2027-05 May\nOther command write.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
    });
    expect(otherAttempt.kind).toBe("refused");
    if (otherAttempt.kind === "refused") {
      expect(otherAttempt.fault.kind).toBe("pending-publication");
      expect(otherAttempt.fault.repair).toContain("fixture-block put");
    }

    const resumed = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-part-written-2",
      puts: twoPuts,
      fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=2" },
    });
    expect(
      resumed.kind === "committed" && resumed.outcome.kind === "written",
    ).toBe(true);

    const afterCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(afterCheck.kind === "envelope" && afterCheck.exitCode === 0).toBe(
      true,
    );
    if (afterCheck.kind === "envelope") {
      expect(readFamilyCheckFindings(afterCheck.envelope.result.data)).toEqual(
        [],
      );
    }
  });
});
