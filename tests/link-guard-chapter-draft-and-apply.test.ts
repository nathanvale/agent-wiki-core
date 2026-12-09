import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LinkGuard, LinkGuardAnswer } from "../src/commands/mount.ts";
import { contactValues } from "../src/contact-values/rules.ts";
import {
  runChapterPlanDraftEnvelopeInProcess,
  runChapterPlanDraftInProcess,
} from "./support/draft-audit.ts";
import {
  bogusLinkGuardAnswer,
  collectFilesRecursive,
  createLinkGuardCli,
  setupChapterLinkWiki,
  writeAprilDraft,
} from "./support/link-guard.ts";

const linkRefA = "x0123456789abcdef01234567";
const linkRefB = "xfedcba9876543210fedcba98";
const sentinelCitedText = "CITED_TEXT_SENTINEL_ORCHARD_KETTLE_ALPHA";
const sentinelApprovalDate = "APPROVAL_STAMP_SENTINEL_ORCHARD_Q";
const sentinelRevocationDate = "REVOCATION_STAMP_SENTINEL_MEADOW_Z";
const sentinelThrow = "GUARD_THROW_SENTINEL_LANTERN_BETA";
const sentinelReturn = "GUARD_RETURN_SENTINEL_PAVILION_GAMMA";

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
    const sentinels = [
      sentinelCitedText,
      sentinelApprovalDate,
      sentinelRevocationDate,
      sentinelThrow,
      sentinelReturn,
    ];
    for (const sentinel of sentinels) {
      expect(contactValues(sentinel, { mode: "strict" })).toEqual([]);
    }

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

    const fixtureTable = new Map([
      [
        linkRefB,
        {
          citingRecord: "person_other",
          citedText: sentinelCitedText,
          approvedOn: sentinelApprovalDate,
          revokedOn: sentinelRevocationDate,
        },
      ],
    ]);

    const modes: readonly {
      readonly name: string;
      readonly guard?: LinkGuard;
      readonly timeoutMs?: number;
    }[] = [
      { name: "unknown", guard: () => Promise.resolve("unavailable") },
      {
        name: "revoked",
        guard: () => {
          void fixtureTable.get(linkRefB)?.revokedOn;
          return Promise.resolve("unavailable");
        },
      },
      {
        name: "wrong-citing-record",
        guard: (req) =>
          Promise.resolve(
            req.citingRecord === "person_other" ? "link-only" : "unavailable",
          ),
      },
      { name: "erased", guard: () => Promise.resolve("unavailable") },
      { name: "no-guard" },
      {
        name: "thrown-error",
        guard: () => Promise.reject(new Error(sentinelThrow)),
      },
      {
        name: "hung-timeout",
        timeoutMs: 50,
        guard: ({ signal }) =>
          new Promise((_resolve, reject) => {
            signal?.addEventListener(
              "abort",
              () => {
                reject(new Error(sentinelThrow));
              },
              { once: true },
            );
          }),
      },
      {
        name: "bogus-return",
        guard: () => Promise.resolve(bogusLinkGuardAnswer(sentinelReturn)),
      },
    ];

    const details: string[] = [];
    const serializedEnvelopes: string[] = [];
    for (const mode of modes) {
      const cli = createLinkGuardCli({
        stateHome: setup.stateHome,
        ...(mode.guard === undefined ? {} : { linkGuard: mode.guard }),
        ...(mode.timeoutMs === undefined
          ? {}
          : { linkGuardTimeoutMs: mode.timeoutMs }),
      });
      const envelope = await runChapterPlanDraftEnvelopeInProcess(
        cli,
        setup.wiki,
        draftPath,
      );
      serializedEnvelopes.push(JSON.stringify(envelope));
      const audit = await runChapterPlanDraftInProcess(
        cli,
        setup.wiki,
        draftPath,
      );
      const unavailable = audit.findings.filter(
        (item) => item.kind === "link-unavailable",
      );
      expect(unavailable.length).toBe(1);
      details.push(unavailable[0]?.detail ?? "");
    }

    expect(new Set(details).size).toBe(1);
    const allBytes = [
      ...serializedEnvelopes,
      ...collectFilesRecursive(setup.stateHome).map((file) =>
        readFileSync(file).toString("utf8"),
      ),
    ].join("\n");
    for (const sentinel of sentinels) {
      expect(allBytes.includes(sentinel)).toBe(false);
    }
  });

  test("deduplicates repeated link reference in one chapter and re-asks guard at chapter apply time, refusing on revocation", async () => {
    const setup = await setupChapterLinkWiki();
    const notePath = join(setup.wiki, "wiki/people/ada-mercer.md");
    const noteBefore = readFileSync(notePath, "utf8");

    let callCount = 0;
    let approved = true;
    const guard: LinkGuard = () => {
      callCount += 1;
      return Promise.resolve(approved ? "link-only" : "unavailable");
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

    approved = false;
    const applied = await cli.inProcess([
      "chapter",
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
    expect(readFileSync(notePath, "utf8")).toBe(noteBefore);
  });
});
