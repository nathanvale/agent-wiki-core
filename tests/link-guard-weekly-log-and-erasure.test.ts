import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { LinkGuard, LinkGuardAnswer } from "../src/commands/mount.ts";
import { remainingErasureSteps } from "../src/ingestion/erasure/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { draftAuditClock } from "./support/draft-audit.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { writeDraftFile } from "./support/draft-audit.ts";

const linkRefA = "x0123456789abcdef01234567";

function bogusLinkGuardAnswer(value: string): LinkGuardAnswer {
  const box: { answer: LinkGuardAnswer } = { answer: "unavailable" };
  Reflect.set(box, "answer", value);
  return box.answer;
}

function createWeeklyLogLinkCli(options: {
  readonly stateHome: string;
  readonly linkGuard?: LinkGuard;
  readonly linkGuardTimeoutMs?: number;
}) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: options.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(draftAuditClock),
      ...(options.linkGuard === undefined
        ? {}
        : { linkGuard: options.linkGuard }),
      ...(options.linkGuardTimeoutMs === undefined
        ? {}
        : { linkGuardTimeoutMs: options.linkGuardTimeoutMs }),
    },
  });
}

async function setupWeeklyLogLinkWiki() {
  const base = await writeRecordedBlocks([]);
  const seedCli = createWeeklyLogLinkCli({ stateHome: base.stateHome });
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
  test("weekly-log plan --draft emits byte-identical link-unavailable across failure modes", async () => {
    const setup = await setupWeeklyLogLinkWiki();
    const draftPath = writeDraftFile(
      `L1\t2026-04-12\t2026-W15\tperson_ada\tinteraction\tChecked in mid-April.\t2026-04-12\tchat:ada-april, link ${linkRefA}\t-\t-\tnormal\t-\n`,
      "weekly-log-draft.tsv",
    );

    const modes: readonly {
      readonly guard?: LinkGuard;
      readonly timeoutMs?: number;
    }[] = [
      { guard: () => Promise.resolve("unavailable") },
      {},
      {
        guard: () => Promise.reject(new Error("SENTINEL_LOG_THROW_441")),
      },
      {
        timeoutMs: 50,
        guard: ({ signal }) =>
          new Promise((_resolve, reject) => {
            signal?.addEventListener(
              "abort",
              () => {
                reject(new Error("SENTINEL_LOG_TIMEOUT_442"));
              },
              { once: true },
            );
          }),
      },
      {
        guard: () =>
          Promise.resolve(bogusLinkGuardAnswer("SENTINEL_LOG_BOGUS_443")),
      },
    ];

    const details: string[] = [];
    for (const mode of modes) {
      const cli = createWeeklyLogLinkCli({
        stateHome: setup.stateHome,
        ...(mode.guard === undefined ? {} : { linkGuard: mode.guard }),
        ...(mode.timeoutMs === undefined
          ? {}
          : { linkGuardTimeoutMs: mode.timeoutMs }),
      });
      const outcome = await cli.inProcess([
        "weekly-log",
        "plan",
        "--wiki",
        setup.wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ]);
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind === "envelope") {
        const draft = readWeeklyLogDraftFindings(outcome.envelope.result.data);
        expect(draft.status).toBe("findings");
        const unavailable = draft.findings.filter(
          (item) => item.kind === "link-unavailable",
        );
        expect(unavailable.length).toBe(1);
        details.push(unavailable[0]?.detail ?? "");
      }
    }
    expect(new Set(details).size).toBe(1);
  });

  test("weekly-log apply re-asks linkGuard and refuses cleanly if approval was revoked after plan --draft", async () => {
    const setup = await setupWeeklyLogLinkWiki();
    const draftPath = writeDraftFile(
      `L1\t2026-04-12\t2026-W15\tperson_ada\tinteraction\tChecked in mid-April.\t2026-04-12\tchat:ada-april, link ${linkRefA}\t-\t-\tnormal\t-\n`,
      "weekly-log-reask.tsv",
    );

    let callCount = 0;
    let approved = true;
    const cli = createWeeklyLogLinkCli({
      stateHome: setup.stateHome,
      linkGuard: () => {
        callCount += 1;
        return Promise.resolve(approved ? "link-only" : "unavailable");
      },
    });

    const planned = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      setup.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind === "envelope") {
      expect(
        readWeeklyLogDraftFindings(planned.envelope.result.data).status,
      ).toBe("awaiting-approval");
    }
    expect(callCount).toBe(1);

    approved = false;
    const applied = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      setup.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(callCount).toBe(2);
    expect(applied.kind).toBe("envelope");
    if (applied.kind === "envelope") {
      expect(applied.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(JSON.stringify(applied.envelope.result.data)).toContain(
        "link-unavailable",
      );
    }
    const logPath = join(setup.wiki, "weekly-log", "2026.tsv");
    expect(existsSync(logPath) ? readFileSync(logPath, "utf8") : "").toBe("");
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
});
