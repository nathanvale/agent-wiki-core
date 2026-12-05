import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  buildChapterBlock,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";

describe("spec O check 3: audit refusal leaves note, store and journal unchanged", () => {
  test("a draft with findings from rules, history and the new chapter is refused with DOMAIN_WIKI_WRITE_REFUSED carrying the same findings as chapter plan --draft", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const notePath = `${fixture.wiki}/wiki/people/ada-mercer.md`;
    const noteBytesBefore = readFileSync(notePath);
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;

    const tamperedMarch = fixture.marchPlain.replace(
      "Spring beds cleared",
      "Spring beds redone",
    );
    const faultyDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(null, [
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: They were flaky at the allotment gate."],
          provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-05-14 by Ada`,
        }),
        tamperedMarch,
        fixture.febPlain,
      ]),
    );

    const planAudit = await runChapterPlanDraftInProcess(
      cli,
      fixture.wiki,
      faultyDraftPath,
    );
    expect(planAudit.status).toBe("findings");
    expect(planAudit.findings.map((finding) => finding.kind)).toEqual([
      "label-word",
      "earlier-chapter-changed",
      "approval-date",
    ]);

    const applyRun = await runChapterApplyInProcess(
      cli,
      fixture.wiki,
      faultyDraftPath,
    );
    expect(applyRun.exitCode).toBe(3);
    expect(applyRun.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(applyRun.envelope.result.transactionState).toBe("unchanged");
    expect(applyRun.envelope.result.effects).toEqual({
      completed: [],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    });
    expect(applyRun.envelope.result.data).toEqual({
      findings: planAudit.findings,
    });

    expect(readFileSync(notePath)).toEqual(noteBytesBefore);
    const storeAfter = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfter.kind).toBe("ok");
    if (storeAfter.kind !== "ok") return;
    expect(storeAfter.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );

    const stateReport = await cli.inProcess(["state", "report"]);
    expect(stateReport.kind).toBe("envelope");
    if (stateReport.kind !== "envelope") return;
    const reportData = readObject(
      stateReport.envelope.result.data,
      "state report data",
      (r) => r,
    );
    expect(reportData["unfinished"]).toEqual([]);
  });

  test("refuses a draft whose front matter does not parse as YAML with DOMAIN_WIKI_WRITE_REFUSED before writing anything", async () => {
    const fixture = await setupCleanFirstChapterWiki();
    const noteBytesBefore = readFileSync(fixture.notePath);
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;

    const validDraft = readFileSync(fixture.draftPath, "utf8");
    const bodyStart = validDraft.indexOf("## Relationship");
    expect(bodyStart).toBeGreaterThan(-1);
    const malformedDraftPath = writeDraftFile(
      `---\nsummary: "Ada is a friend\n---\n\n${validDraft.slice(bodyStart)}`,
    );

    const refused = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      malformedDraftPath,
    );
    expect(refused.exitCode).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(refused.envelope.result.transactionState).toBe("unchanged");
    expect(refused.envelope.result.effects).toEqual({
      completed: [],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    });
    expect(refused.envelope.message).toContain("front matter");
    expect(refused.envelope.message).toContain("Repair:");

    expect(readFileSync(fixture.notePath)).toEqual(noteBytesBefore);
    const storeAfter = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfter.kind).toBe("ok");
    if (storeAfter.kind !== "ok") return;
    expect(storeAfter.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );
  });
});
