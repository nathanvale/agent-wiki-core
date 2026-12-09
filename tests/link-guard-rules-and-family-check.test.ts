import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type LinkGuard,
  type LinkGuardAnswer,
  unavailablePlaceholder,
} from "../src/commands/mount.ts";
import {
  checkLinkReferences,
  hasNoteLinkReference,
  parseLinkReference,
} from "../src/relationship/link-guard/rules.ts";
import { assertRelationshipSettings } from "../src/relationship/settings/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { hungLinkGuardProbePath } from "./support/link-guard-timeout-probe.ts";
import {
  approvedChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const validLinkRef = "x0123456789abcdef01234567";
const secondLinkRef = "xfedcba9876543210fedcba98";
const validHeader =
  "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";

async function runFamilyCheckFindings(
  wiki: string,
  stateHome: string,
  linkGuard?: LinkGuard,
): Promise<readonly { readonly check: string; readonly kind: string }[]> {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      ...(linkGuard === undefined ? {} : { linkGuard }),
    },
  });
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") return [];
  const data = outcome.envelope.result.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return [];
  }
  const rawFindings: unknown = Reflect.get(data, "findings");
  if (!Array.isArray(rawFindings)) return [];
  return rawFindings.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return [];
    }
    const check: unknown = Reflect.get(entry, "check");
    const kind: unknown = Reflect.get(entry, "kind");
    return typeof check === "string" && typeof kind === "string"
      ? [{ check, kind }]
      : [];
  });
}

describe("Spec M ticket 3: LinkReference, LinkGuard seam, and family check rules", () => {
  test("parses branded LinkReference grammar, exports unavailablePlaceholder, and validates settings", () => {
    expect(unavailablePlaceholder).toBe("(unavailable)");
    expect(String(parseLinkReference(validLinkRef))).toBe(validLinkRef);
    expect(parseLinkReference("x0123456789ABCDEF01234567")).toBeNull();
    expect(parseLinkReference("x0123456789abcdef0123456")).toBeNull();
    expect(parseLinkReference("not-a-ref")).toBeNull();
    expect(hasNoteLinkReference(`[[${validLinkRef}]]`)).toBe(true);
    expect(hasNoteLinkReference(`![[${validLinkRef}]]`)).toBe(true);
    expect(hasNoteLinkReference(`[note](${validLinkRef})`)).toBe(true);
    expect(hasNoteLinkReference(`link ${validLinkRef}`)).toBe(false);

    const invalidGuardSettings = { ...defaultCombinedRelationshipSettings };
    Reflect.set(invalidGuardSettings, "linkGuard", "not-a-function");
    expect(() => assertRelationshipSettings(invalidGuardSettings)).toThrow(
      /linkGuard must be a function/,
    );
    expect(() =>
      assertRelationshipSettings({
        ...defaultCombinedRelationshipSettings,
        linkGuardTimeoutMs: 0,
      }),
    ).toThrow(/linkGuardTimeoutMs/);
  });

  test("checkLinkReferences deduplicates per invocation, never caches across calls, and handles failures without leaking", async () => {
    const first = parseLinkReference(validLinkRef);
    const second = parseLinkReference(secondLinkRef);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (first === null || second === null) return;

    let callCount = 0;
    const seenOrder: string[] = [];
    const guard: LinkGuard = (request) => {
      callCount += 1;
      seenOrder.push(request.reference);
      if (request.reference === first) return Promise.resolve("link-only");
      const box: { answer: LinkGuardAnswer } = { answer: "unavailable" };
      Reflect.set(box, "answer", "BOGUS_SENTINEL_RETURN");
      return Promise.resolve(box.answer);
    };

    const firstRun = await checkLinkReferences({
      references: [first, first, second, first],
      citingRecord: "person_ada",
      purpose: "audit",
      guard,
    });
    expect(callCount).toBe(2);
    expect(seenOrder).toEqual([first, second]);
    expect(firstRun.get(first)).toBe("link-only");
    expect(firstRun.get(second)).toBe("unavailable");

    await checkLinkReferences({
      references: [first],
      citingRecord: "person_ada",
      purpose: "audit",
      guard,
    });
    expect(callCount).toBe(3);

    const noGuardRun = await checkLinkReferences({
      references: [first],
      citingRecord: "person_ada",
      purpose: "audit",
    });
    expect(noGuardRun.get(first)).toBe("unavailable");
  });

  test(
    "real child process with a hung guard returns unavailable within timeout and exits cleanly without leaked timers",
    () => {
      const started = Date.now();
      const result = spawnCliPlain(hungLinkGuardProbePath, [], {
        timeoutMilliseconds: 4_000,
      });
      const elapsedMs = Date.now() - started;
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).not.toContain(
        "SENTINEL_ABORT_REASON_MUST_NOT_LEAK",
      );
      expect(JSON.parse(result.stdout.trim())).toEqual({
        answer: "unavailable",
        aborted: true,
      });
      expect(elapsedMs).toBeLessThan(3_500);
    },
    testTimeoutForCommands(1),
  );

  test(
    "real child process with a fast-resolving guard clears its 60s timeout timer and exits well under 5 seconds",
    () => {
      const started = Date.now();
      const result = spawnCliPlain(hungLinkGuardProbePath, ["fast-resolve"], {
        timeoutMilliseconds: 5_000,
      });
      const elapsedMs = Date.now() - started;
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe("");
      expect(JSON.parse(result.stdout.trim())).toEqual({
        answer: "link-only",
        aborted: false,
      });
      expect(elapsedMs).toBeLessThan(5_000);
    },
    testTimeoutForCommands(1),
  );

  test("family check accepts valid link reference beside held evidence in chapter claim and weekly log without calling linkGuard", async () => {
    const chapterHeading = "2026-03 March · Spring beds cleared";
    const chapterSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const base = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: approvedChapterPlainWith(chapterHeading, chapterSummary),
        appearance: "approved",
        fields: `window 2026-03-01 to 2026-03-31 Europe/Lisbon; counted 12 texts; written episodes 1; other episodes 0; reflections 0; coverage gaps none; read-through 12; evidence basis v1:sha256:${"a".repeat(64)}; claim evidence 1: chat:1, link ${validLinkRef}; approved 2026-04-02 by Ada; links 1`,
      },
    ]);
    mkdirSync(join(base.wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(base.wiki, "weekly-log", "2026.tsv"),
      `${validHeader}\nL1\t2026-03-10\t2026-W11\tperson_ada\tinteraction\tMet at gate.\t2026-03-10\tchat:1, link ${validLinkRef}\t-\t-\tnormal\t-\n`,
      "utf8",
    );

    let guardCalls = 0;
    const findings = await runFamilyCheckFindings(
      base.wiki,
      base.stateHome,
      () => {
        guardCalls += 1;
        return Promise.resolve("unavailable");
      },
    );
    expect(guardCalls).toBe(0);
    expect(findings.filter((item) => item.kind.includes("link"))).toEqual([]);
  });

  test("family check reports evidence-link-malformed for malformed link entries in chapter claims and weekly log rows", async () => {
    const chapterHeading = "2026-03 March · Spring beds cleared";
    const chapterSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const base = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: approvedChapterPlainWith(chapterHeading, chapterSummary),
        appearance: "approved",
        fields: `window 2026-03-01 to 2026-03-31 Europe/Lisbon; counted 12 texts; written episodes 1; other episodes 0; reflections 0; coverage gaps none; read-through 12; evidence basis v1:sha256:${"a".repeat(64)}; claim evidence 1: chat:1, link not-a-ref; approved 2026-04-02 by Ada`,
      },
    ]);
    mkdirSync(join(base.wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(base.wiki, "weekly-log", "2026.tsv"),
      `${validHeader}\nL1\t2026-03-10\t2026-W11\tperson_ada\tinteraction\tMet at gate.\t2026-03-10\tlink not-a-ref\t-\t-\tnormal\t-\n`,
      "utf8",
    );

    const findings = await runFamilyCheckFindings(base.wiki, base.stateHome);
    const linkMalformed = findings.filter(
      (item) => item.kind === "evidence-link-malformed",
    );
    expect(linkMalformed).toEqual([
      { check: "relationship", kind: "evidence-link-malformed" },
      { check: "weekly-log", kind: "evidence-link-malformed" },
    ]);
    expect(
      findings.some((item) => item.kind === "evidence-unknown-entry"),
    ).toBe(false);
  });

  test("family check rejects a valid link reference in a fact-table block entry with evidence-unknown-entry", async () => {
    const base = await writeRecordedBlocks([
      {
        key: "Standing facts",
        plain: [
          "### Standing facts",
          "",
          "| Fact | Value | Since | As of |",
          "| --- | --- | --- | --- |",
          "| Role | Designer | 2023 | 2026-06-01 |",
        ].join("\n"),
        appearance: "command",
        fields: `row 1: group=situation; known-by=said; evidence=chat:m1, link ${validLinkRef}`,
      },
    ]);

    const findings = await runFamilyCheckFindings(base.wiki, base.stateHome);
    expect(findings).toContainEqual({
      check: "relationship",
      kind: "evidence-unknown-entry",
    });
  });

  test("family check reports shape-link-wrapped for wikilink, embed, and Markdown link wrappers individually", async () => {
    const wrappers = [
      `[[${validLinkRef}]]`,
      `![[${validLinkRef}]]`,
      `[label](${validLinkRef})`,
    ];
    for (const wrapped of wrappers) {
      const noteWiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada.md": `${relationshipPersonNote({ recordId: "person_ada" })}\n## Notes\n\nSee ${wrapped} for more.\n`,
        },
      });
      const noteFindings = await runFamilyCheckFindings(
        noteWiki,
        join(noteWiki, ".state"),
      );
      expect(
        noteFindings.some(
          (item) =>
            item.check === "relationship" && item.kind === "shape-link-wrapped",
        ),
      ).toBe(true);

      const logWiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada.md": relationshipPersonNote({
            recordId: "person_ada",
          }),
        },
        extraFiles: {
          "weekly-log/2026.tsv": `${validHeader}\nL1\t2026-03-10\t2026-W11\tperson_ada\tinteraction\tMet at gate.\t2026-03-10\t${wrapped}\t-\t-\tnormal\t-\n`,
        },
      });
      const logFindings = await runFamilyCheckFindings(
        logWiki,
        join(logWiki, ".state"),
      );
      expect(
        logFindings.some(
          (item) =>
            item.check === "weekly-log" && item.kind === "shape-link-wrapped",
        ),
      ).toBe(true);
    }
  });
});
