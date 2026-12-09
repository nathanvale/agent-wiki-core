import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LinkGuard, LinkGuardAnswer } from "../src/commands/mount.ts";
import { contactValues } from "../src/contact-values/rules.ts";
import {
  readDraftAudit,
  runChapterPlanDraftInProcess,
} from "./support/draft-audit.ts";
import {
  allLinkGuardSentinels,
  buildLinkGuardFailureModes,
  captureInProcessRun,
  collectZeroLeakText,
  createLinkGuardCli,
  linkRefA,
  setupChapterLinkWiki,
  writeAprilDraft,
} from "./support/link-guard.ts";

describe("Spec M ticket 3: chapter draft-audit, links provenance, apply-time re-ask, and zero-leak scan", () => {
  test("links <N> provenance is excluded from provenanceStem, passes when exact, and emits provenance-differs when missing, off-by-one, or unexpected", async () => {
    const setup = await setupChapterLinkWiki();
    expect(setup.stems.provenanceStem).not.toContain("links ");

    const allowAll: LinkGuard = () => Promise.resolve("link-only");
    const cli = createLinkGuardCli({
      stateHome: setup.stateHome,
      linkGuard: allowAll,
    });

    const validDraft = writeAprilDraft({
      noteBriefPlain: setup.noteBriefPlain,
      marchPlain: setup.marchPlain,
      summaryStem: setup.stems.summaryStem,
      provenanceStem: setup.stems.provenanceStem,
      claims: [
        "- Observed: Checked in mid-April.",
        "- Observed: Mentioned the same reference again.",
      ],
      claimEvidence: `1: chat:ada-april, link ${linkRefA} | 2: chat:ada-april, link ${linkRefA}`,
      linksSuffix: "links 1",
    });
    const validAudit = await runChapterPlanDraftInProcess(
      cli,
      setup.wiki,
      validDraft,
    );
    expect(validAudit.status).toBe("awaiting-approval");
    expect(validAudit.findings).toEqual([]);

    const missingLinksDraft = writeAprilDraft({
      noteBriefPlain: setup.noteBriefPlain,
      marchPlain: setup.marchPlain,
      summaryStem: setup.stems.summaryStem,
      provenanceStem: setup.stems.provenanceStem,
      claims: ["- Observed: Checked in mid-April."],
      claimEvidence: `1: chat:ada-april, link ${linkRefA}`,
    });
    const missingAudit = await runChapterPlanDraftInProcess(
      cli,
      setup.wiki,
      missingLinksDraft,
    );
    expect(
      missingAudit.findings.some(
        (item) =>
          item.kind === "provenance-differs" && item.detail.includes('"links"'),
      ),
    ).toBe(true);

    const offByOneDraft = writeAprilDraft({
      noteBriefPlain: setup.noteBriefPlain,
      marchPlain: setup.marchPlain,
      summaryStem: setup.stems.summaryStem,
      provenanceStem: setup.stems.provenanceStem,
      claims: ["- Observed: Checked in mid-April."],
      claimEvidence: `1: chat:ada-april, link ${linkRefA}`,
      linksSuffix: "links 2",
    });
    const offByOneAudit = await runChapterPlanDraftInProcess(
      cli,
      setup.wiki,
      offByOneDraft,
    );
    expect(
      offByOneAudit.findings.some(
        (item) =>
          item.kind === "provenance-differs" && item.detail.includes('"links"'),
      ),
    ).toBe(true);

    const unexpectedLinksDraft = writeAprilDraft({
      noteBriefPlain: setup.noteBriefPlain,
      marchPlain: setup.marchPlain,
      summaryStem: setup.stems.summaryStem,
      provenanceStem: setup.stems.provenanceStem,
      claims: ["- Observed: Checked in mid-April."],
      claimEvidence: "1: chat:ada-april",
      linksSuffix: "links 1",
    });
    const unexpectedAudit = await runChapterPlanDraftInProcess(
      cli,
      setup.wiki,
      unexpectedLinksDraft,
    );
    expect(
      unexpectedAudit.findings.some(
        (item) =>
          item.kind === "provenance-differs" && item.detail.includes('"links"'),
      ),
    ).toBe(true);
  });

  test("enforces link-only-claim for link-only alone, shown-to-owner alone, and paraphrase missing either Owner's word or a held reflection", async () => {
    const setup = await setupChapterLinkWiki();
    const guardFor =
      (answer: LinkGuardAnswer): LinkGuard =>
      () =>
        Promise.resolve(answer);

    const cases: readonly {
      readonly name: string;
      readonly answer: LinkGuardAnswer;
      readonly claim: string;
      readonly evidence: string;
      readonly expectLinkOnlyClaim: boolean;
    }[] = [
      {
        name: "link-only beside held locator passes",
        answer: "link-only",
        claim: "- Observed: Checked in mid-April.",
        evidence: `1: chat:ada-april, link ${linkRefA}`,
        expectLinkOnlyClaim: false,
      },
      {
        name: "link-only alone fails",
        answer: "link-only",
        claim: "- Observed: Checked in mid-April.",
        evidence: `1: link ${linkRefA}`,
        expectLinkOnlyClaim: true,
      },
      {
        name: "shown-to-owner alone fails",
        answer: "shown-to-owner",
        claim: "- Observed: Checked in mid-April.",
        evidence: `1: link ${linkRefA}`,
        expectLinkOnlyClaim: true,
      },
      {
        name: "paraphrase with Owner's word and held reflection passes",
        answer: "paraphrase",
        claim: "- Owner's word: Kept the April plan quiet.",
        evidence: `1: reflection:ada-refl, link ${linkRefA}`,
        expectLinkOnlyClaim: false,
      },
      {
        name: "paraphrase without Owner's word fails",
        answer: "paraphrase",
        claim: "- Observed: Kept the April plan quiet.",
        evidence: `1: reflection:ada-refl, link ${linkRefA}`,
        expectLinkOnlyClaim: true,
      },
      {
        name: "paraphrase without held reflection fails",
        answer: "paraphrase",
        claim: "- Owner's word: Kept the April plan quiet.",
        evidence: `1: chat:ada-april, link ${linkRefA}`,
        expectLinkOnlyClaim: true,
      },
    ];

    const observed = [];
    for (const entry of cases) {
      const cli = createLinkGuardCli({
        stateHome: setup.stateHome,
        linkGuard: guardFor(entry.answer),
      });
      const draftPath = writeAprilDraft({
        noteBriefPlain: setup.noteBriefPlain,
        marchPlain: setup.marchPlain,
        summaryStem: setup.stems.summaryStem,
        provenanceStem: setup.stems.provenanceStem,
        claims: [entry.claim],
        claimEvidence: entry.evidence,
        linksSuffix: "links 1",
      });
      const audit = await runChapterPlanDraftInProcess(
        cli,
        setup.wiki,
        draftPath,
      );
      observed.push({
        name: entry.name,
        hasLinkOnlyClaim: audit.findings.some(
          (item) => item.kind === "link-only-claim",
        ),
      });
    }

    expect(observed).toEqual(
      cases.map((entry) => ({
        name: entry.name,
        hasLinkOnlyClaim: entry.expectLinkOnlyClaim,
      })),
    );
  });

  test("produces byte-identical link-unavailable across all 8 failure modes and leaks zero sentinels across outputs and XDG_STATE_HOME", async () => {
    expect(
      allLinkGuardSentinels.flatMap((sentinel) =>
        contactValues(sentinel, { mode: "strict" }),
      ),
    ).toEqual([]);

    const setup = await setupChapterLinkWiki();
    const draftPath = writeAprilDraft({
      noteBriefPlain: setup.noteBriefPlain,
      marchPlain: setup.marchPlain,
      summaryStem: setup.stems.summaryStem,
      provenanceStem: setup.stems.provenanceStem,
      claims: ["- Observed: Checked in mid-April."],
      claimEvidence: `1: chat:ada-april, link ${linkRefA}`,
      linksSuffix: "links 1",
    });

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
        "chapter",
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
      const audit = readDraftAudit(captured.outcome.envelope.result.data);
      const unavailable = audit.findings.filter(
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

  test("deduplicates repeated link reference in one chapter and re-asks guard at chapter apply time, refusing on revocation without leaking sentinels", async () => {
    const setup = await setupChapterLinkWiki();
    const notePath = join(setup.wiki, "wiki/people/ada-mercer.md");
    const noteBefore = readFileSync(notePath, "utf8");

    let callCount = 0;
    let phase: "approved" | "unavailable" | "throw" = "approved";
    const guard: LinkGuard = () => {
      callCount += 1;
      if (phase === "approved") return Promise.resolve("link-only");
      if (phase === "unavailable") return Promise.resolve("unavailable");
      return Promise.reject(new Error(allLinkGuardSentinels.join(" ")));
    };
    const cli = createLinkGuardCli({
      stateHome: setup.stateHome,
      linkGuard: guard,
    });

    const draftPath = writeAprilDraft({
      noteBriefPlain: setup.noteBriefPlain,
      marchPlain: setup.marchPlain,
      summaryStem: setup.stems.summaryStem,
      provenanceStem: setup.stems.provenanceStem,
      claims: [
        "- Observed: Checked in mid-April.",
        "- Observed: Follow-up note referencing the same link.",
      ],
      claimEvidence: `1: chat:ada-april, link ${linkRefA} | 2: chat:ada-april, link ${linkRefA}`,
      linksSuffix: "links 1",
    });

    const planned = await runChapterPlanDraftInProcess(
      cli,
      setup.wiki,
      draftPath,
    );
    expect(planned.status).toBe("awaiting-approval");
    expect(callCount).toBe(1);

    const applyArgs = [
      "chapter",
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
      expect(appliedThrown.envelopeJson).toContain("link-unavailable");
    }
    expect(readFileSync(notePath, "utf8")).toBe(noteBefore);

    const allBytes = collectZeroLeakText(
      [appliedUnavailable, appliedThrown],
      setup.stateHome,
    );
    expect(
      allLinkGuardSentinels.filter((sentinel) => allBytes.includes(sentinel)),
    ).toEqual([]);
  });

  test("newly drafted chapter with malformed link reference fails chapter plan --draft with evidence-link-malformed without calling linkGuard", async () => {
    const setup = await setupChapterLinkWiki();
    let callCount = 0;
    const cli = createLinkGuardCli({
      stateHome: setup.stateHome,
      linkGuard: () => {
        callCount += 1;
        return Promise.resolve("link-only");
      },
    });

    const draftPath = writeAprilDraft({
      noteBriefPlain: setup.noteBriefPlain,
      marchPlain: setup.marchPlain,
      summaryStem: setup.stems.summaryStem,
      provenanceStem: setup.stems.provenanceStem,
      claims: ["- Observed: Checked in mid-April."],
      claimEvidence: "1: link not-a-ref",
    });

    const audit = await runChapterPlanDraftInProcess(
      cli,
      setup.wiki,
      draftPath,
    );
    expect(callCount).toBe(0);
    expect(audit.status).toBe("findings");
    expect(
      audit.findings.filter((item) => item.kind === "evidence-link-malformed")
        .length,
    ).toBe(1);

    const applied = await captureInProcessRun(cli, [
      "chapter",
      "apply",
      "--wiki",
      setup.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(callCount).toBe(0);
    expect(applied.outcome.kind).toBe("envelope");
    if (applied.outcome.kind === "envelope") {
      expect(applied.outcome.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(applied.envelopeJson).toContain("evidence-link-malformed");
    }
  });
});
