import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { remainingErasureSteps } from "../src/ingestion/erasure/rules.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import {
  allLinkGuardSentinels,
  bogusLinkGuardAnswer,
  buildLinkGuardFailureModes,
  captureInProcessRun,
  collectZeroLeakText,
  createLinkGuardCli,
  linkGuardSentinels,
  linkRefA,
} from "./support/link-guard.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";

async function setupWeeklyLogLinkWiki() {
  const base = await writeRecordedBlocks([]);
  const seedCli = createLinkGuardCli({ stateHome: base.stateHome });
  await pushBatchInProcess(seedCli, base.wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-03-01T00:00:00Z", through: "2026-05-01T00:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id: "ada-april",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:ada-april",
        occurred: "2026-04-12T10:00:00Z",
      },
    ],
  });
  return base;
}

function readWeeklyLogDraftFindings(data: unknown): {
  readonly status: string;
  readonly findings: readonly {
    readonly kind: string;
    readonly detail: string;
  }[];
} {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { status: "", findings: [] };
  }
  const draft: unknown = Reflect.get(data, "draft");
  if (typeof draft !== "object" || draft === null || Array.isArray(draft)) {
    return { status: "", findings: [] };
  }
  const status: unknown = Reflect.get(draft, "status");
  const rawFindings: unknown = Reflect.get(draft, "findings");
  const findings = Array.isArray(rawFindings)
    ? rawFindings.flatMap((entry) => {
        if (
          typeof entry !== "object" ||
          entry === null ||
          Array.isArray(entry)
        ) {
          return [];
        }
        const kind: unknown = Reflect.get(entry, "kind");
        const detail: unknown = Reflect.get(entry, "detail");
        return typeof kind === "string" && typeof detail === "string"
          ? [{ kind, detail }]
          : [];
      })
    : [];
  return {
    status: typeof status === "string" ? status : "",
    findings,
  };
}

describe("Spec M ticket 3: weekly-log link guard re-ask and erasure locked-storage line", () => {
  test("weekly-log plan --draft emits byte-identical link-unavailable across all 8 failure modes and leaks zero sentinels", async () => {
    const setup = await setupWeeklyLogLinkWiki();
    const draftPath = writeDraftFile(
      `L1\t2026-04-12\t2026-W15\tperson_ada\tinteraction\tChecked in mid-April.\t2026-04-12\tchat:ada-april, link ${linkRefA}\t-\t-\tnormal\t-\n`,
      "weekly-log-draft.tsv",
    );

    const modes = buildLinkGuardFailureModes();
    const details: string[] = [];
    const captures = [];
    for (const mode of modes) {
      const cli = createLinkGuardCli({
        stateHome: setup.stateHome,
        ...(mode.guard === undefined ? {} : { linkGuard: mode.guard }),
        ...(mode.timeoutMs === undefined
          ? {}
          : { linkGuardTimeoutMs: mode.timeoutMs }),
      });
      const captured = await captureInProcessRun(cli, [
        "weekly-log",
        "plan",
        "--wiki",
        setup.wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ]);
      captures.push(captured);
      if (captured.outcome.kind !== "envelope") {
        throw new Error(`Expected envelope for mode ${mode.name}.`);
      }
      const draft = readWeeklyLogDraftFindings(
        captured.outcome.envelope.result.data,
      );
      if (draft.status !== "findings") {
        throw new Error(
          `Expected findings status for mode ${mode.name}, got ${draft.status}.`,
        );
      }
      const unavailable = draft.findings.filter(
        (item) => item.kind === "link-unavailable",
      );
      if (unavailable.length !== 1) {
        throw new Error(
          `Expected 1 link-unavailable finding for mode ${mode.name}, got ${String(unavailable.length)}.`,
        );
      }
      details.push(unavailable[0]?.detail ?? "");
    }
    expect(details.length).toBe(8);
    expect(new Set(details).size).toBe(1);
    const allBytes = collectZeroLeakText(captures, setup.stateHome);
    expect(
      allLinkGuardSentinels.filter((sentinel) => allBytes.includes(sentinel)),
    ).toEqual([]);
  });

  test("weekly-log apply re-asks linkGuard and refuses cleanly on revocation or failure without leaking sentinels", async () => {
    const setup = await setupWeeklyLogLinkWiki();
    const draftPath = writeDraftFile(
      `L1\t2026-04-12\t2026-W15\tperson_ada\tinteraction\tChecked in mid-April.\t2026-04-12\tchat:ada-april, link ${linkRefA}\t-\t-\tnormal\t-\n`,
      "weekly-log-reask.tsv",
    );

    let callCount = 0;
    let phase: "approved" | "unavailable" | "throw" | "bogus" = "approved";
    const cli = createLinkGuardCli({
      stateHome: setup.stateHome,
      linkGuard: () => {
        callCount += 1;
        if (phase === "approved") return Promise.resolve("link-only");
        if (phase === "unavailable") return Promise.resolve("unavailable");
        if (phase === "bogus") {
          return Promise.resolve(
            bogusLinkGuardAnswer(linkGuardSentinels.bogusReturn),
          );
        }
        return Promise.reject(new Error(allLinkGuardSentinels.join(" ")));
      },
    });

    const planned = await captureInProcessRun(cli, [
      "weekly-log",
      "plan",
      "--wiki",
      setup.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(planned.outcome.kind).toBe("envelope");
    if (planned.outcome.kind === "envelope") {
      expect(
        readWeeklyLogDraftFindings(planned.outcome.envelope.result.data).status,
      ).toBe("awaiting-approval");
    }
    expect(callCount).toBe(1);

    const applyArgs = [
      "weekly-log",
      "apply",
      "--wiki",
      setup.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ];

    phase = "unavailable";
    const appliedUnavailable = await captureInProcessRun(cli, applyArgs);
    expect(callCount).toBe(2);
    expect(appliedUnavailable.outcome.kind).toBe("envelope");
    if (appliedUnavailable.outcome.kind === "envelope") {
      expect(appliedUnavailable.outcome.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(appliedUnavailable.envelopeJson).toContain("link-unavailable");
    }

    phase = "throw";
    const appliedThrown = await captureInProcessRun(cli, applyArgs);
    expect(callCount).toBe(3);
    expect(appliedThrown.outcome.kind).toBe("envelope");
    if (appliedThrown.outcome.kind === "envelope") {
      expect(appliedThrown.outcome.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
    }

    phase = "bogus";
    const appliedBogus = await captureInProcessRun(cli, applyArgs);
    expect(callCount).toBe(4);
    expect(appliedBogus.outcome.kind).toBe("envelope");
    if (appliedBogus.outcome.kind === "envelope") {
      expect(appliedBogus.outcome.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
    }

    const logPath = join(setup.wiki, "weekly-log", "2026.tsv");
    expect(existsSync(logPath) ? readFileSync(logPath, "utf8") : "").toBe("");

    const allBytes = collectZeroLeakText(
      [appliedUnavailable, appliedThrown, appliedBogus],
      setup.stateHome,
    );
    expect(
      allLinkGuardSentinels.filter((sentinel) => allBytes.includes(sentinel)),
    ).toEqual([]);
  });

  test("Spec G erasure reply includes the locked-storage line naming no person or note", () => {
    const lockedLine = remainingErasureSteps.find((line) =>
      /strictest notes.*locked storage/i.test(line),
    );
    expect(lockedLine).toBeDefined();
    expect(lockedLine).toBe(
      "Strictest notes kept in locked storage are not reached by erasure.",
    );
    expect(lockedLine).not.toMatch(/person_/);
  });

  test("weekly-log plan --draft does not call linkGuard or emit link-unavailable for a row belonging to another record", async () => {
    const setup = await setupWeeklyLogLinkWiki();
    const draftPath = writeDraftFile(
      `L1\t2026-04-12\t2026-W15\tperson_other\tinteraction\tChecked in mid-April.\t2026-04-12\tchat:ada-april, link ${linkRefA}\t-\t-\tnormal\t-\n`,
      "weekly-log-other-record.tsv",
    );

    let callCount = 0;
    const cli = createLinkGuardCli({
      stateHome: setup.stateHome,
      linkGuard: () => {
        callCount += 1;
        return Promise.resolve("unavailable");
      },
    });

    const captured = await captureInProcessRun(cli, [
      "weekly-log",
      "plan",
      "--wiki",
      setup.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(callCount).toBe(0);
    expect(captured.outcome.kind).toBe("envelope");
    if (captured.outcome.kind === "envelope") {
      const draft = readWeeklyLogDraftFindings(
        captured.outcome.envelope.result.data,
      );
      expect(draft.status).toBe("findings");
      const kinds = draft.findings.map((item) => item.kind);
      expect(kinds).toContain("row-other-record");
      expect(kinds).not.toContain("link-unavailable");
    }
  });
});
