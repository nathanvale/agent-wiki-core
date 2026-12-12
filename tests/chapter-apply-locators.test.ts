import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import {
  buildChapterBlock,
  defaultDraftThroughLine,
  draftAuditClosingDay,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";

describe("spec O check 3: locator parity", () => {
  test("chapter apply refuses a draft with locator-not-held with the same findings as plan --draft and writes nothing, then writes once fixed", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const notePath = `${fixture.wiki}/wiki/people/ada-mercer.md`;
    const noteBytesBefore = readFileSync(notePath);
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;

    const notHeldDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:missing; approved ${draftAuditClosingDay} by Ada`,
        }),
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );

    const planAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      notHeldDraftPath,
    );
    expect(planAudit.status).toBe("findings");
    expect(
      planAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "locator-not-held", line: 11 }]);

    const applyRefused = await runChapterApplyInProcess(
      cli,
      fixture.wiki,
      notHeldDraftPath,
    );
    expect(applyRefused.exitCode, applyRefused.envelope.message).toBe(3);
    expect(applyRefused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(applyRefused.envelope.result.transactionState).toBe("unchanged");
    expect(applyRefused.envelope.result.effects).toEqual({
      completed: [],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    });
    expect(applyRefused.envelope.result.data).toEqual({
      findings: planAudit.findings,
    });
    expect(readFileSync(notePath)).toEqual(noteBytesBefore);
    const storeAfterRefusal = readItemStore(
      storeSelectionIn(fixture.stateHome),
    );
    expect(storeAfterRefusal.kind).toBe("ok");
    if (storeAfterRefusal.kind !== "ok") return;
    expect(storeAfterRefusal.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );

    const heldDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const applyOk = await runChapterApplyInProcess(
      cli,
      fixture.wiki,
      heldDraftPath,
    );
    expect(applyOk.exitCode, applyOk.envelope.message).toBe(0);
    expect(applyOk.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(readFileSync(notePath, "utf8")).toContain(
      "2026-04 April · Seedlings planted",
    );
  });
});
