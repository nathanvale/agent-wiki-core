import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

async function setupHeadingAuditWiki(options: {
  readonly currentContext?: string;
  readonly omitCreated?: boolean;
  readonly relationship?: string;
}) {
  let noteText = relationshipPersonNote({
    recordId: "person_ada",
    ...(options.currentContext === undefined
      ? {}
      : { currentContext: options.currentContext }),
    ...(options.relationship === undefined
      ? {}
      : { relationship: options.relationship }),
  });
  if (options.omitCreated === true) {
    noteText = noteText.replace('created: "2026-10-01"\n', "");
  }
  const wiki = familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": noteText,
    },
    extraFiles: {
      "item-store-id.json": `${JSON.stringify({ version: 1, storeId: firstStoreId })}\n`,
    },
  });
  const stateHome = newStateHome();
  const cli = createDraftAuditCli(stateHome);
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2025-11-01T00:00:00Z",
      through: "2025-12-01T00:00:00Z",
    },
    records: ["person_ada"],
    items: [
      {
        id: "chat-1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:1",
        occurred: "2025-11-10T10:00:00Z",
      },
    ],
  });
  const stems = await readPlanStems(cli, wiki);
  const validChapter = buildChapterBlock({
    heading: `${stems.chapterKey} November · Quiet autumn catch-up`,
    summaryLine: `${stems.summaryStem} · approved by Ada`,
    claims: ["- Observed: We met once at the allotment."],
    provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
  });
  const draftPath = writeDraftFile(buildDraftSection([validChapter]));
  return {
    wiki,
    cli,
    draftPath,
    notePath: join(wiki, "wiki/people/ada-mercer.md"),
  };
}

describe("spec I check 3: empty heading", () => {
  test("non-empty Current relationship context gives the same shape finding in family check and plan --draft at draft line 1, while base-field faults appear only in family check", async () => {
    const fixture = await setupHeadingAuditWiki({
      currentContext: "Keep discussions brief after late shifts.",
      omitCreated: true,
    });

    const checkRun = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    const checkFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    );
    const checkBaseFaults = checkFindings.filter(
      (finding) => finding.check === "base-fields",
    );
    expect(checkBaseFaults.length).toBeGreaterThan(0);

    const checkHeadingFindings = checkFindings.filter(
      (finding) => finding.kind === "shape-heading-not-empty",
    );
    expect(checkHeadingFindings).toEqual([]);

    writeFileSync(
      fixture.notePath,
      relationshipPersonNote({
        recordId: "person_ada",
        currentContext: "Keep discussions brief after late shifts.",
        relationship: "### The story so far\n\n- **Next:** Saturday coffee.",
      }).replace('created: "2026-10-01"\n', ""),
      "utf8",
    );

    const checkWithSectionRun = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(checkWithSectionRun.kind).toBe("envelope");
    if (checkWithSectionRun.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    const checkWithSectionFindings = readFamilyCheckFindings(
      checkWithSectionRun.envelope.result.data,
    );
    const familyHeadingFinding = checkWithSectionFindings.find(
      (finding) => finding.kind === "shape-heading-not-empty",
    );
    expect(familyHeadingFinding).toBeDefined();
    expect(familyHeadingFinding?.check).toBe("relationship");
    expect(familyHeadingFinding?.detail).toContain(
      "Current relationship context",
    );
    expect(
      checkWithSectionFindings.some(
        (finding) => finding.check === "base-fields",
      ),
    ).toBe(true);

    const audit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(audit.status).toBe("findings");
    expect(audit.findings).toEqual([
      {
        check: "relationship",
        kind: "shape-heading-not-empty",
        line: 1,
        detail: familyHeadingFinding?.detail ?? "",
      },
    ]);
    expect(
      audit.findings.some((finding) => finding.check === "base-fields"),
    ).toBe(false);
  });

  test("negative control: empty Current relationship context with valid base fields gives neither finding in family check or plan --draft", async () => {
    const fixture = await setupHeadingAuditWiki({
      currentContext: "",
      omitCreated: false,
      relationship: "### The story so far\n\n- **Next:** Saturday coffee.",
    });

    const checkRun = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    const checkFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    );
    expect(
      checkFindings.filter(
        (finding) =>
          finding.kind === "shape-heading-not-empty" ||
          finding.check === "base-fields",
      ),
    ).toEqual([]);

    const audit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });
  });
});
