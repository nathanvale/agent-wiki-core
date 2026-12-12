import { describe, expect, test } from "bun:test";
import type { OriginalAccess } from "agent-wiki-core/ingestion";
import { readRecordsArray } from "./support/chapter-plan.ts";
import {
  chatAbsent,
  chatAdaOpen,
  chatAdaRetracted,
  chatOther,
  mailUnschemed,
  queryEvidenceEntry,
  seedSchemedWiki,
} from "./support/evidence-show-original-access.ts";
import {
  captureProcessRun,
  seedEvidenceShowWiki,
} from "./support/evidence-show.ts";
import { readObject } from "./support/json.ts";
import { linkRefA } from "./support/link-guard.ts";

describe("spec R ticket 3: original access on evidence show", () => {
  test("computes original open on normal and high notes for schemed held items, none for unschemed and not-held items, and omits original on link, chapter, and log entries", async () => {
    const normalSeed = await seedSchemedWiki({ noteLevel: "normal" });
    const highSeed = await seedSchemedWiki({ noteLevel: "high" });
    const fullSeed = await seedEvidenceShowWiki();
    const expectedOpen: OriginalAccess = "open";
    const expectedNone: OriginalAccess = "none";

    const normalOpen = await queryEvidenceEntry(
      normalSeed.cli,
      normalSeed.wiki,
      chatAdaOpen,
    );
    expect(normalOpen["kind"]).toBe("locator");
    expect(normalOpen["original"]).toBe(expectedOpen);

    const highOpen = await queryEvidenceEntry(
      highSeed.cli,
      highSeed.wiki,
      chatAdaOpen,
    );
    expect(highOpen["kind"]).toBe("locator");
    expect(highOpen["original"]).toBe(expectedOpen);

    const unschemed = await queryEvidenceEntry(
      normalSeed.cli,
      normalSeed.wiki,
      mailUnschemed,
    );
    expect(unschemed["kind"]).toBe("locator");
    expect(unschemed["original"]).toBe(expectedNone);

    for (const missingRef of [chatAdaRetracted, chatOther, chatAbsent]) {
      const entry = await queryEvidenceEntry(
        normalSeed.cli,
        normalSeed.wiki,
        missingRef,
      );
      expect(entry["kind"]).toBe("not-held");
      expect(entry["original"]).toBe(expectedNone);
    }

    const releasedLink = await queryEvidenceEntry(
      normalSeed.cli,
      normalSeed.wiki,
      `link ${linkRefA}`,
    );
    expect(releasedLink["kind"]).toBe("link");
    expect(Object.hasOwn(releasedLink, "original")).toBe(false);

    const chapterEntry = await queryEvidenceEntry(
      fullSeed.cli,
      fullSeed.wiki,
      "chapter 2026-03",
    );
    expect(chapterEntry["kind"]).toBe("chapter");
    expect(Object.hasOwn(chapterEntry, "original")).toBe(false);

    const logEntry = await queryEvidenceEntry(
      fullSeed.cli,
      fullSeed.wiki,
      "log L1",
    );
    expect(logEntry["kind"]).toBe("log");
    expect(Object.hasOwn(logEntry, "original")).toBe(false);
  });

  test("computes original ask-owner on strictest notes for schemed held items and none for unschemed, retracted, other-record, and absent items, while omitting original on unavailable links", async () => {
    const strictestSeed = await seedSchemedWiki({ noteLevel: "strictest" });
    const expectedAskOwner: OriginalAccess = "ask-owner";
    const expectedNone: OriginalAccess = "none";

    const claimRun = await strictestSeed.cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      strictestSeed.wiki,
      "--record",
      "person_ada",
      "--reference",
      "claim 2026-04 1",
    ]);
    expect(claimRun.kind).toBe("envelope");
    if (claimRun.kind !== "envelope") return;
    expect(claimRun.exitCode, claimRun.envelope.message).toBe(0);
    const data = readObject(claimRun.envelope.result.data, "data", (r) => r);
    expect(data["draftLevel"]).toBe("strictest");
    const claim = readObject(data["claim"], "claim", (r) => r);
    const entries = readRecordsArray(claim["entries"], "entries");
    expect(entries).toHaveLength(6);

    expect(entries[0]?.["kind"]).toBe("locator");
    expect(entries[0]?.["original"]).toBe(expectedAskOwner);
    expect(entries[1]?.["kind"]).toBe("locator");
    expect(entries[1]?.["original"]).toBe(expectedNone);
    expect(entries[2]?.["kind"]).toBe("not-held");
    expect(entries[2]?.["original"]).toBe(expectedNone);
    expect(entries[3]?.["kind"]).toBe("not-held");
    expect(entries[3]?.["original"]).toBe(expectedNone);
    expect(entries[4]?.["kind"]).toBe("not-held");
    expect(entries[4]?.["original"]).toBe(expectedNone);
    expect(entries[5]?.["kind"]).toBe("link-unavailable");
    expect(Object.hasOwn(entries[5] ?? {}, "original")).toBe(false);
  });

  test("renders original access in plain output through captureProcessRun for normal open and strictest ask-owner notes", async () => {
    const normalSeed = await seedSchemedWiki({ noteLevel: "normal" });
    const strictestSeed = await seedSchemedWiki({ noteLevel: "strictest" });
    const claimArgs = (wiki: string) => [
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "claim 2026-04 1",
    ];

    const normalPlain = await captureProcessRun(
      normalSeed.cli,
      claimArgs(normalSeed.wiki),
    );
    expect(normalPlain.exitCode, normalPlain.stderr).toBe(0);
    expect(normalPlain.stdout).toContain(
      `${chatAdaOpen} (2026-04-10 · chat · direct · interaction · original: open)`,
    );
    expect(normalPlain.stdout).toContain(
      `${mailUnschemed} (2026-04-14 · mail · inbox · interaction · original: none)`,
    );
    expect(normalPlain.stdout).toContain(
      `${chatAdaRetracted} (not held: locator · original: none)`,
    );

    const strictestPlain = await captureProcessRun(
      strictestSeed.cli,
      claimArgs(strictestSeed.wiki),
    );
    expect(strictestPlain.exitCode, strictestPlain.stderr).toBe(0);
    expect(strictestPlain.stdout).toContain(
      `${chatAdaOpen} (2026-04-10 · chat · direct · interaction · original: ask-owner)`,
    );
    expect(strictestPlain.stdout).toContain(
      `${mailUnschemed} (2026-04-14 · mail · inbox · interaction · original: none)`,
    );
    expect(strictestPlain.stdout).toContain(
      `${chatAdaRetracted} (not held: locator · original: none)`,
    );
  });
});
